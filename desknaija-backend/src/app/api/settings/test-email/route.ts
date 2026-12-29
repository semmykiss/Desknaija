import { NextResponse } from "next/server";
import { guardTenantPermission } from "@/lib/authz/http";
import { appUrl, sendEmail } from "@/lib/services/email";
import { writeAudit } from "@/lib/audit";

/**
 * Send a test email to the signed-in workspace admin using the saved sender
 * settings and active delivery provider. Transactional: it sends even when
 * notification emails are switched off, and is recorded in the outbox.
 */
export async function POST() {
  const guard = await guardTenantPermission("settings.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const result = await sendEmail({
    tenantId: actor.tenantId,
    to: actor.email,
    subject: "DeskNaija email test",
    content: {
      eyebrow: "Email test",
      heading: "Your email setup is working",
      preheader:
        "This is a test email from your DeskNaija workspace. If you received it, outgoing email delivery is configured.",
      greeting: `Hi ${actor.name},`,
      paragraphs: [
        "This is a test email from your DeskNaija workspace. If you received it, outgoing email delivery is configured correctly.",
        "Reply to this message to check that your support address receives replies.",
      ],
      cta: {
        label: "Open email settings",
        url: `${appUrl()}/dashboard/settings`,
      },
      footnote:
        "You're receiving this because a workspace admin sent a test email from Settings → Email.",
    },
    kind: "test",
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "settings.email_tested",
    entityType: "tenant",
    entityId: actor.tenantId,
    details: {
      to: actor.email,
      status: result.status,
      provider: result.provider ?? null,
      error: result.error ?? null,
    },
  });

  return NextResponse.json({
    ok: result.status === "sent" || result.status === "stub",
    to: actor.email,
    status: result.status,
    provider: result.provider ?? null,
    error: result.error ?? null,
  });
}
