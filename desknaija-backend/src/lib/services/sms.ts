/**
 * Outbound SMS delivery for ticket replies.
 *
 * Picks the tenant's active SMS channel (TextBee or generic HTTP gateway),
 * sends the reply to the customer's phone and records the outbound message in
 * `channel_messages` so it appears in the channel ledger. Delivery failures
 * are reported back to the caller and never throw.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections, channelMessages, tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { decryptSecret } from "@/lib/crypto/secrets";
import { isSmsChannelType, SMS_CHANNEL_TYPES } from "@/lib/channels/sms";
import { resolveTextBeeConfig, sendTextBeeSms } from "@/lib/channels/textbee";
import {
  resolveSmsGatewayConfig,
  sendSmsGatewayMessage,
} from "@/lib/channels/sms-gateway";

export type SendSmsResult = {
  status: "sent" | "failed";
  provider: "textbee" | "sms_gateway";
  connectionId: string;
  error?: string;
};

export async function sendTicketReplySms(input: {
  tenantId: string;
  ticketId: string;
  to: string;
  body: string;
}): Promise<SendSmsResult | null> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("sms", tenant.settings)) return null;

  const rows = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, input.tenantId),
        inArray(channelConnections.type, [...SMS_CHANNEL_TYPES]),
        eq(channelConnections.status, "active"),
      ),
    )
    .orderBy(channelConnections.createdAt);
  if (!rows.length) return null;

  let lastError: string | null = null;
  let lastRow = rows[rows.length - 1];

  for (const row of rows) {
    if (!isSmsChannelType(row.type)) continue;
    lastRow = row;
    let secret: string | null = null;
    if (row.secret) {
      try {
        secret = decryptSecret(row.secret);
      } catch (error) {
        lastError =
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Channel secret could not be decrypted";
        continue;
      }
    }

    try {
      let providerMessageId: string | null = null;
      if (row.type === "textbee") {
        const config = resolveTextBeeConfig({
          address: row.address,
          config: (row.config ?? {}) as Record<string, unknown>,
          secret,
        });
        if (!config)
          throw new Error(
            "TextBee is not configured for this channel (device id and API key required)",
          );
        const result = await sendTextBeeSms(config, {
          recipients: [input.to],
          message: input.body,
        });
        providerMessageId = result.providerMessageId;
      } else {
        const config = resolveSmsGatewayConfig({
          address: row.address,
          config: (row.config ?? {}) as Record<string, unknown>,
          secret,
        });
        if (!config)
          throw new Error(
            "SMS gateway is not configured for this channel (endpoint required)",
          );
        const result = await sendSmsGatewayMessage(config, {
          to: input.to,
          message: input.body,
        });
        providerMessageId = result.providerMessageId;
      }

      const now = new Date();
      const fallbackId = `${row.id}:${now.getTime()}:${Math.random()
        .toString(36)
        .slice(2, 10)}`;
      await db
        .insert(channelMessages)
        .values({
          tenantId: input.tenantId,
          connectionId: row.id,
          externalId: `out:${providerMessageId ?? fallbackId}`.slice(0, 512),
          internetMessageId: null,
          conversationId: null,
          direction: "outbound",
          ticketId: input.ticketId,
          fromAddress: row.address.slice(0, 320),
          subject: input.body.replace(/\s+/g, " ").trim().slice(0, 400),
          status: "sent",
          receivedAt: now,
        })
        .onConflictDoNothing();

      await db
        .update(channelConnections)
        .set({
          lastSyncAt: now,
          lastError: null,
          status: "active",
          updatedAt: now,
        })
        .where(eq(channelConnections.id, row.id));

      return {
        status: "sent",
        provider: row.type,
        connectionId: row.id,
      };
    } catch (error) {
      lastError =
        error instanceof Error
          ? error.message.slice(0, 500)
          : "SMS delivery failed";
    }
  }

  if (lastRow && isSmsChannelType(lastRow.type)) {
    await db
      .update(channelConnections)
      .set({ lastError, updatedAt: new Date() })
      .where(eq(channelConnections.id, lastRow.id));
    return {
      status: "failed",
      provider: lastRow.type,
      connectionId: lastRow.id,
      error: lastError ?? "SMS delivery failed",
    };
  }
  return null;
}
