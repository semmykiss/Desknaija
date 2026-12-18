import { Resend } from "resend";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections, channelMessages, emailLog, tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { decryptSecret } from "@/lib/crypto/secrets";
import { resolveGraphConfig, sendGraphMail } from "@/lib/channels/graph";

export type SendEmailInput = {
  tenantId: string;
  to: string;
  subject: string;
  body: string;
  kind?: "notification" | "reply" | "acknowledgement" | "csat" | "invite" | "password_reset";
  ticketId?: string | null;
  replyTo?: string;
};

export function appUrl(): string {
  return process.env.NEXTAUTH_URL ?? "http://localhost:3000";
}

function toHtml(text: string): string {
  const escaped = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] as string));
  return `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.6;color:#0f172a">${escaped
    .split("\n")
    .map((l) => `<p style="margin:0 0 10px">${l || "&nbsp;"}</p>`)
    .join("")}<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0"/><p style="color:#64748b;font-size:12px">Sent via DeskNaija</p></div>`;
}

type GraphAttempt = {
  status: "sent" | "failed";
  provider: "graph";
  error?: string;
};

/**
 * Deliver through the tenant's Microsoft Graph channel when one is connected
 * and the feature is enabled. Returns null when Graph is not applicable.
 */
async function tryGraphDelivery(input: SendEmailInput): Promise<GraphAttempt | null> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, input.tenantId)).limit(1);
  if (!tenant || !isFeatureEnabled("emailGraph", tenant.settings)) return null;

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.tenantId, input.tenantId),
        eq(channelConnections.type, "email_graph"),
        eq(channelConnections.status, "active")
      )
    )
    .orderBy(channelConnections.createdAt)
    .limit(1);
  if (!connection) return null;

  let secret: string | null = null;
  if (connection.secret) {
    try {
      secret = decryptSecret(connection.secret);
    } catch (error) {
      return {
        status: "failed",
        provider: "graph",
        error: error instanceof Error ? error.message : "Channel secret could not be decrypted",
      };
    }
  }
  const config = resolveGraphConfig({
    address: connection.address,
    config: (connection.config ?? {}) as Record<string, unknown>,
    secret,
  });
  if (!config) {
    return {
      status: "failed",
      provider: "graph",
      error: "Graph channel is not fully configured (tenant id, client id, client secret, mailbox)",
    };
  }

  // Thread replies onto the last message we handled for this ticket.
  let inReplyTo: string | null = null;
  let conversationId: string | null = null;
  if (input.ticketId) {
    const [last] = await db
      .select({
        internetMessageId: channelMessages.internetMessageId,
        conversationId: channelMessages.conversationId,
      })
      .from(channelMessages)
      .where(
        and(
          eq(channelMessages.tenantId, input.tenantId),
          eq(channelMessages.ticketId, input.ticketId),
          isNotNull(channelMessages.internetMessageId)
        )
      )
      .orderBy(desc(channelMessages.createdAt))
      .limit(1);
    if (last?.internetMessageId) {
      inReplyTo = last.internetMessageId;
      conversationId = last.conversationId ?? null;
    }
  }

  try {
    const { messageId } = await sendGraphMail(config, {
      to: input.to,
      subject: input.subject,
      body: input.body,
      html: toHtml(input.body),
      replyTo: input.replyTo,
      inReplyTo,
      references: inReplyTo ? [inReplyTo] : [],
    });

    // Record the outbound message so later replies (both directions) thread.
    await db
      .insert(channelMessages)
      .values({
        tenantId: input.tenantId,
        connectionId: connection.id,
        externalId: `out:${messageId}`,
        internetMessageId: messageId,
        conversationId,
        direction: "outbound",
        ticketId: input.ticketId ?? null,
        fromAddress: config.mailbox.toLowerCase(),
        subject: input.subject.slice(0, 400),
        status: "sent",
        receivedAt: new Date(),
      })
      .onConflictDoNothing();

    return { status: "sent", provider: "graph" };
  } catch (error) {
    return {
      status: "failed",
      provider: "graph",
      error: error instanceof Error ? error.message.slice(0, 500) : "Graph delivery failed",
    };
  }
}

/**
 * Sends an email through the tenant's Graph channel when connected, otherwise
 * via Resend when a real API key is configured. Every attempt is recorded in
 * the outbox; with no provider it is logged as `stub` so nothing is lost in
 * demo/dev mode.
 */
export async function sendEmail(input: SendEmailInput): Promise<{ status: "sent" | "stub" | "failed"; error?: string }> {
  let status: "sent" | "stub" | "failed" = "stub";
  let provider = "stub";
  let error: string | undefined;

  const graph = await tryGraphDelivery(input).catch((e) => ({
    status: "failed" as const,
    provider: "graph" as const,
    error: e instanceof Error ? e.message : "Graph delivery failed",
  }));

  if (graph) {
    status = graph.status;
    provider = graph.provider;
    error = graph.error;
  } else {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM ?? "DeskNaija Support <support@desknaija.demo>";
    provider = "resend";
    if (apiKey && !apiKey.startsWith("re_placeholder")) {
      try {
        const resend = new Resend(apiKey);
        const result = await resend.emails.send({
          from,
          to: input.to,
          subject: input.subject,
          html: toHtml(input.body),
          replyTo: input.replyTo,
        });
        if (result.error) {
          status = "failed";
          error = result.error.message;
        } else {
          status = "sent";
        }
      } catch (e) {
        status = "failed";
        error = e instanceof Error ? e.message : "Unknown email error";
      }
    } else {
      // No provider: keep the stub outbox behaviour but label it honestly.
      provider = "stub";
    }
  }

  try {
    await db.insert(emailLog).values({
      tenantId: input.tenantId,
      to: input.to,
      subject: input.subject,
      body: input.body,
      kind: input.kind ?? "notification",
      status,
      provider,
      error,
      ticketId: input.ticketId ?? null,
    });
  } catch (e) {
    console.error("Failed to record email log", e);
  }

  return { status, error };
}
