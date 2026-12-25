/**
 * Contact intelligence for live chat (SalesIQ-style).
 *
 * Auto-saves every chat visitor as a customer "contact" in the tenant's CRM-like
 * customers table, enriching them with:
 *   - device type (desktop / mobile / tablet)
 *   - operating system (from the browser user agent)
 *   - browser
 *   - location (city / country / region via best-effort IP lookup)
 *   - live browsing context (current URL, referrer, page views)
 *
 * Everything is best-effort and non-blocking: chat must never fail because a
 * geo-lookup or a contact-save hiccup.
 */

import { db } from "@/lib/db";
import { customers, chatVisitors, chatConversations } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";

export type DeviceProfile = {
  device: string;
  os: string;
  browser: string;
};

/** Parse a user-agent string into device / OS / browser (no external deps). */
export function parseUserAgent(ua: string | null | undefined): DeviceProfile {
  const s = (ua || "").toLowerCase();
  let device = "Desktop";
  if (/ipad|tablet|silk|kindle/.test(s)) device = "Tablet";
  else if (
    /iphone|ipod|android.*mobile|mobile.*android|windows phone|blackberry/.test(
      s,
    )
  )
    device = "Mobile";

  let os = "Unknown";
  if (/windows nt 10/.test(s)) os = "Windows 10/11";
  else if (/windows nt 6\.3/.test(s)) os = "Windows 8.1";
  else if (/windows/.test(s)) os = "Windows";
  else if (/iphone|ipad|ipod/.test(s))
    os = /iphone os (\d+)/.test(s)
      ? `iOS ${(s.match(/iphone os (\d+)/) || [])[1]}`
      : "iOS";
  else if (/android (\d+)/.test(s))
    os = `Android ${(s.match(/android (\d+)/) || [])[1]}`;
  else if (/mac os x|macintosh/.test(s)) os = "macOS";
  else if (/linux/.test(s)) os = "Linux";
  else if (/cros/.test(s)) os = "ChromeOS";

  let browser = "Unknown";
  if (/edg\//.test(s)) browser = "Edge";
  else if (/chrome\/|crios\//.test(s)) browser = "Chrome";
  else if (/firefox\/|fxios\//.test(s)) browser = "Firefox";
  else if (/safari\//.test(s) && !/chrome/.test(s)) browser = "Safari";
  else if (/msie|trident/.test(s)) browser = "Internet Explorer";
  else if (/opera|opr\//.test(s)) browser = "Opera";

  return { device, os, browser };
}

type GeoInfo = { city?: string; country?: string; region?: string };

/** Best-effort IP geolocation using the free ip-api.com endpoint (no key). */
export async function lookupIp(
  ip: string | null | undefined,
): Promise<GeoInfo> {
  if (!ip) return {};
  // Skip private / loopback addresses (PGlite dev, local demos)
  if (
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|localhost)/.test(ip)
  )
    return {};
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=city,country,regionName,status`,
      {
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) return {};
    const data = (await res.json()) as {
      status?: string;
      city?: string;
      country?: string;
      regionName?: string;
    };
    if (data.status !== "success") return {};
    return { city: data.city, country: data.country, region: data.regionName };
  } catch {
    return {};
  }
}

/**
 * Auto-save (or update) a contact for a chat visitor.
 * Upsert by email when available, otherwise by a deterministic session email.
 * Rich context is stored in the customer's metadata under `chat`.
 */
export async function syncVisitorContact(params: {
  tenantId: string;
  visitorId: string;
}): Promise<string | null> {
  try {
    const [visitor] = await db
      .select()
      .from(chatVisitors)
      .where(
        and(
          eq(chatVisitors.id, params.visitorId),
          eq(chatVisitors.tenantId, params.tenantId),
        ),
      )
      .limit(1);
    if (!visitor) return null;

    // Link an existing conversation's customer if a ticket was already converted
    const [link] = await db
      .select({ customerId: chatConversations.ticketId })
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.visitorId, visitor.id),
          eq(chatConversations.tenantId, params.tenantId),
        ),
      )
      .limit(1);

    const profile = parseUserAgent(visitor.userAgent || "");
    const context = (visitor.metadata as Record<string, unknown>)?.context as
      Record<string, unknown> | undefined;

    // Best-effort location from IP if the visitor didn't supply city/country
    const geo =
      !visitor.city && !visitor.country
        ? await lookupIp(visitor.ipAddress)
        : {};
    const city = visitor.city || geo.city || null;
    const country = visitor.country || geo.country || null;

    const email =
      visitor.email || `chat-${visitor.sessionId.slice(0, 24)}@visitors.local`;
    const name = visitor.name || "Chat Visitor";

    const chatMeta = {
      source: "live-chat",
      visitorId: visitor.id,
      sessionId: visitor.sessionId,
      device: visitor.device || profile.device,
      os: profile.os,
      browser: visitor.browser || profile.browser,
      ipAddress: visitor.ipAddress || null,
      city,
      country,
      region: geo.region || null,
      currentUrl: context?.currentUrl || null,
      pageTitle: context?.pageTitle || null,
      referrer: context?.referrer || null,
      landingPage: context?.landingPage || null,
      pageViews: context?.pageViews || null,
      firstSeenAt: visitor.createdAt?.toISOString?.() ?? null,
      lastSeenAt: visitor.lastSeenAt?.toISOString?.() ?? null,
      updatedAt: new Date().toISOString(),
    };

    // Find existing contact by email within the tenant
    const [existing] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, params.tenantId),
          eq(customers.email, email),
        ),
      )
      .limit(1);

    let contactId: string;
    if (existing) {
      const merged = {
        ...((existing.metadata as Record<string, unknown>) ?? {}),
        chat: chatMeta,
      };
      await db
        .update(customers)
        .set({
          name:
            existing.name === "Chat Visitor" && visitor.name
              ? visitor.name
              : existing.name,
          phone: visitor.phone || existing.phone,
          company: visitor.company || existing.company,
          metadata: merged,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, existing.id));
      contactId = existing.id;
    } else {
      const [created] = await db
        .insert(customers)
        .values({
          tenantId: params.tenantId,
          name,
          email,
          phone: visitor.phone || null,
          company: visitor.company || null,
          locale: (context?.language as string)?.slice(0, 20) || "en",
          metadata: { source: "live-chat", chat: chatMeta },
        })
        .returning();
      contactId = created.id;
    }

    // Link the visitor to the contact for future reference
    await db
      .update(chatVisitors)
      .set({
        metadata: {
          ...((visitor.metadata as Record<string, unknown>) ?? {}),
          customerId: contactId,
        },
      })
      .where(eq(chatVisitors.id, visitor.id));

    return contactId;
  } catch {
    // Never let contact sync break chat
    return null;
  }
}
