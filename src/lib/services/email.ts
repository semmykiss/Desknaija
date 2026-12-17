import { Resend } from "resend";
import { db } from "@/lib/db";
import { emailLog } from "@/lib/db/schema";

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

/**
 * Sends an email via Resend when a real API key is configured; otherwise it is
 * recorded in the email outbox as `stub` so nothing is lost in demo/dev mode.
 */
export async function sendEmail(input: SendEmailInput): Promise<{ status: "sent" | "stub" | "failed"; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "DeskNaija Support <support@desknaija.demo>";
  let status: "sent" | "stub" | "failed" = "stub";
  let error: string | undefined;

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
  }

  try {
    await db.insert(emailLog).values({
      tenantId: input.tenantId,
      to: input.to,
      subject: input.subject,
      body: input.body,
      kind: input.kind ?? "notification",
      status,
      error,
      ticketId: input.ticketId ?? null,
    });
  } catch (e) {
    console.error("Failed to record email log", e);
  }

  return { status, error };
}
