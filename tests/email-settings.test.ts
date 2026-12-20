/**
 * Email settings unit tests (no DB, no network): sender resolution, From
 * header formatting, support-email Reply-To, notification switches and
 * tenant-settings normalisation.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_NOTIFICATIONS, getSettings } from "@/lib/settings";
import {
  escapeDisplayName,
  formatFromAddress,
  isEmailNotificationEnabled,
  parseFromHeader,
  resolveEmailSender,
  resolveReplyTo,
  type EmailKind,
} from "@/lib/services/email";

const ENV = { EMAIL_FROM: "Acme Support <support@acme.ng>" };
const NOTIF = { ...DEFAULT_EMAIL_NOTIFICATIONS };

describe("From header parsing and formatting", () => {
  it("parses a display name + angle-bracket address, a quoted name and a bare address", () => {
    expect(parseFromHeader('Acme Support <support@acme.ng>')).toEqual({ name: "Acme Support", email: "support@acme.ng" });
    expect(parseFromHeader('"Ada Obi" <Ada@Acme.NG>')).toEqual({ name: "Ada Obi", email: "ada@acme.ng" });
    expect(parseFromHeader("  Support@Acme.NG ")).toEqual({ name: null, email: "support@acme.ng" });
  });

  it("rejects empty, missing and malformed addresses", () => {
    expect(parseFromHeader(undefined)).toEqual({ name: null, email: null });
    expect(parseFromHeader("   ")).toEqual({ name: null, email: null });
    expect(parseFromHeader("not-an-email")).toEqual({ name: null, email: null });
    expect(parseFromHeader("Name <not-an-email>")).toEqual({ name: "Name", email: null });
  });

  it("strips CR/LF and escapes quotes/backslashes in display names", () => {
    expect(escapeDisplayName('Acme "Support" \\ Ltd')).toBe('Acme \\"Support\\" \\\\ Ltd');
    expect(escapeDisplayName("Acme\r\nBcc: evil@example.test")).toBe("Acme Bcc: evil@example.test");
    const header = formatFromAddress("Acme\r\nBcc: evil@example.test", "support@acme.ng");
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toBe("Acme Bcc: evil@example.test <support@acme.ng>");
  });

  it("formats a bare address when no display name is set", () => {
    expect(formatFromAddress(null, "support@acme.ng")).toBe("support@acme.ng");
    expect(formatFromAddress("   ", "support@acme.ng")).toBe("support@acme.ng");
    expect(formatFromAddress("Acme Support", "support@acme.ng")).toBe("Acme Support <support@acme.ng>");
  });
});

describe("resolveEmailSender", () => {
  it("falls back to EMAIL_FROM when the workspace has no sender settings", () => {
    expect(resolveEmailSender(undefined, ENV)).toEqual({
      name: "Acme Support",
      email: "support@acme.ng",
      from: "Acme Support <support@acme.ng>",
    });
    expect(resolveEmailSender({ fromName: "", fromEmail: "" }, ENV)).toEqual({
      name: "Acme Support",
      email: "support@acme.ng",
      from: "Acme Support <support@acme.ng>",
    });
  });

  it("uses built-in defaults when EMAIL_FROM is absent", () => {
    expect(resolveEmailSender(undefined, {})).toEqual({
      name: "DeskNaija Support",
      email: "support@desknaija.demo",
      from: "DeskNaija Support <support@desknaija.demo>",
    });
  });

  it("lets workspace sender name and email override the server default", () => {
    expect(resolveEmailSender({ fromName: "  Naija Help ", fromEmail: " Help@Naija.NG " }, ENV)).toEqual({
      name: "Naija Help",
      email: "help@naija.ng",
      from: "Naija Help <help@naija.ng>",
    });
  });

  it("keeps the server email when only a sender name is set", () => {
    expect(resolveEmailSender({ fromName: "Naija Help", fromEmail: "" }, ENV)).toEqual({
      name: "Naija Help",
      email: "support@acme.ng",
      from: "Naija Help <support@acme.ng>",
    });
  });

  it("sends as a bare address when only a sender email is set", () => {
    expect(resolveEmailSender({ fromName: "", fromEmail: "help@naija.ng" }, ENV)).toEqual({
      name: null,
      email: "help@naija.ng",
      from: "help@naija.ng",
    });
  });

  it("ignores a malformed workspace sender email and falls back to the server email", () => {
    expect(resolveEmailSender({ fromName: "", fromEmail: "not-an-email" }, ENV)).toEqual({
      name: "Acme Support",
      email: "support@acme.ng",
      from: "Acme Support <support@acme.ng>",
    });
    expect(resolveEmailSender({ fromName: "Naija Help", fromEmail: "not-an-email" }, ENV)).toEqual({
      name: "Naija Help",
      email: "support@acme.ng",
      from: "Naija Help <support@acme.ng>",
    });
  });

  it("safely handles a workspace name containing CR/LF", () => {
    const resolved = resolveEmailSender({ fromName: "Naija\r\nHelp", fromEmail: "help@naija.ng" }, ENV);
    expect(resolved.from).toBe("Naija Help <help@naija.ng>");
    expect(resolved.from).not.toMatch(/[\r\n]/);
  });
});

describe("resolveReplyTo", () => {
  it("uses a valid support email as Reply-To, lower-cased and trimmed", () => {
    expect(resolveReplyTo({ portal: { supportEmail: "  Help@Acme.NG " } })).toBe("help@acme.ng");
  });

  it("returns undefined for missing, blank or invalid support emails", () => {
    expect(resolveReplyTo(undefined)).toBeUndefined();
    expect(resolveReplyTo({})).toBeUndefined();
    expect(resolveReplyTo({ portal: { supportEmail: "" } })).toBeUndefined();
    expect(resolveReplyTo({ portal: { supportEmail: "support" } })).toBeUndefined();
    expect(resolveReplyTo({ portal: { supportEmail: "a@b" } })).toBeUndefined();
  });
});

describe("isEmailNotificationEnabled", () => {
  it("matches the documented defaults: notifications on, agent email alerts off", () => {
    expect(NOTIF).toEqual({ enabled: true, replies: true, acknowledgements: true, csat: true, agentNotifications: false });
    for (const kind of ["reply", "acknowledgement", "csat", "notification"] as EmailKind[]) {
      expect(isEmailNotificationEnabled(kind, NOTIF)).toBe(true);
    }
    expect(isEmailNotificationEnabled("agent_notification", NOTIF)).toBe(false);
    expect(isEmailNotificationEnabled("invite", NOTIF)).toBe(true);
    expect(isEmailNotificationEnabled("password_reset", NOTIF)).toBe(true);
    expect(isEmailNotificationEnabled("test", NOTIF)).toBe(true);
  });

  it("master switch off suppresses notifications but never transactional mail", () => {
    const off = { ...NOTIF, enabled: false, agentNotifications: true };
    expect(isEmailNotificationEnabled("reply", off)).toBe(false);
    expect(isEmailNotificationEnabled("acknowledgement", off)).toBe(false);
    expect(isEmailNotificationEnabled("csat", off)).toBe(false);
    expect(isEmailNotificationEnabled("agent_notification", off)).toBe(false);
    expect(isEmailNotificationEnabled(undefined, off)).toBe(false);
    expect(isEmailNotificationEnabled("invite", off)).toBe(true);
    expect(isEmailNotificationEnabled("password_reset", off)).toBe(true);
    expect(isEmailNotificationEnabled("test", off)).toBe(true);
  });

  it("per-event switches only affect their own kind", () => {
    const switches = { ...NOTIF, replies: false, csat: false };
    expect(isEmailNotificationEnabled("reply", switches)).toBe(false);
    expect(isEmailNotificationEnabled("csat", switches)).toBe(false);
    expect(isEmailNotificationEnabled("acknowledgement", switches)).toBe(true);
    expect(isEmailNotificationEnabled("notification", switches)).toBe(true);
    expect(isEmailNotificationEnabled("invite", switches)).toBe(true);

    const noAck = { ...NOTIF, acknowledgements: false };
    expect(isEmailNotificationEnabled("acknowledgement", noAck)).toBe(false);
    expect(isEmailNotificationEnabled("reply", noAck)).toBe(true);
  });

  it("gates agent notification email on the agentNotifications switch", () => {
    expect(isEmailNotificationEnabled("agent_notification", { ...NOTIF, agentNotifications: true })).toBe(true);
    expect(isEmailNotificationEnabled("agent_notification", { ...NOTIF, agentNotifications: false })).toBe(false);
  });
});

describe("getSettings email normalisation", () => {
  it("provides notification defaults when the workspace has no email block", () => {
    const settings = getSettings({});
    expect(settings.email).toEqual({ notifications: DEFAULT_EMAIL_NOTIFICATIONS });
  });

  it("normalises sender fields and merges partial notification switches with defaults", () => {
    const settings = getSettings({
      email: {
        fromName: "  Naija Help  ",
        fromEmail: "  Help@Naija.NG ",
        notifications: { csat: false, agentNotifications: true },
      },
    });
    expect(settings.email).toEqual({
      fromName: "Naija Help",
      fromEmail: "help@naija.ng",
      notifications: { enabled: true, replies: true, acknowledgements: true, csat: false, agentNotifications: true },
    });
  });

  it("omits empty sender fields after trimming", () => {
    const settings = getSettings({ email: { fromName: "   ", fromEmail: "", notifications: { enabled: false } } });
    expect(settings.email.fromName).toBeUndefined();
    expect(settings.email.fromEmail).toBeUndefined();
    expect(settings.email.notifications.enabled).toBe(false);
  });

  it("tolerates malformed email blocks without throwing", () => {
    expect(getSettings({ email: null }).email).toEqual({ notifications: DEFAULT_EMAIL_NOTIFICATIONS });
    expect(getSettings({ email: { notifications: "nope" } }).email).toEqual({ notifications: DEFAULT_EMAIL_NOTIFICATIONS });
  });
});
