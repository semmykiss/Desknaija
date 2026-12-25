import { NextResponse } from "next/server";
import { getOrCreateVisitor } from "@/lib/services/chat";
import { markActive } from "@/lib/chat-presence";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { clientIpFromHeaders } from "@/lib/http/client-ip";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  name: z.string().max(200).optional(),
  email: z.string().email().max(320).optional(),
  phone: z.string().max(50).optional(),
  company: z.string().max(200).optional(),
  country: z.string().max(100).optional(),
  city: z.string().max(100).optional(),
  device: z.string().max(100).optional(),
  browser: z.string().max(100).optional(),
  ipAddress: z.string().max(50).optional(),
  userAgent: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

export async function POST(req: Request) {
  // Public endpoint - no session required. Tenant is derived from a header or default.
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const parsed = body.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const visitor = await getOrCreateVisitor({
    tenantId,
    sessionId: parsed.data.sessionId,
    name: parsed.data.name ?? null,
    email: parsed.data.email ?? null,
    phone: parsed.data.phone ?? null,
    company: parsed.data.company ?? null,
    country: parsed.data.country ?? null,
    city: parsed.data.city ?? null,
    device: parsed.data.device ?? null,
    browser: parsed.data.browser ?? null,
    ipAddress: parsed.data.ipAddress ?? clientIpFromHeaders(req.headers),
    userAgent: parsed.data.userAgent ?? null,
    metadata: parsed.data.metadata,
  });

  markActive(visitorPresenceKey(tenantId, parsed.data.sessionId));
  return NextResponse.json({ visitor }, { status: 201 });
}
