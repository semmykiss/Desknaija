/**
 * WhatsApp service desk Phase 3 pure unit tests (no database/network).
 *
 * Covers per-tenant WhatsApp routing settings, business hours in
 * Africa/Lagos (inclusive start, exclusive end, weekends, overnight),
 * online-only round-robin routing, manual mode, after-hours auto-reply and
 * supervisor alert decisions, active-conversation key helpers and durable
 * presence collision helpers.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WHATSAPP_AFTER_HOURS_MESSAGE,
  DEFAULT_WHATSAPP_BUSINESS_HOURS,
  isValidTimeZone,
  mergeWhatsAppSettings,
  normalizeWhatsAppSettings,
} from "@/lib/channels/whatsapp-settings";
import {
  decideWhatsAppAssignment,
  isWithinBusinessHours,
  selectRoundRobinCandidate,
  zonedClock,
} from "@/lib/channels/whatsapp-routing";
import {
  isActiveTicketStage,
  normalizeWaId,
  whatsAppConversationKeyFromTicket,
} from "@/lib/channels/whatsapp-active";
import {
  activeReplyingPeer,
  filterActivePeers,
  PRESENCE_TTL_MS,
  type PresencePeer,
} from "@/lib/ticket-presence";

const HOURS = DEFAULT_WHATSAPP_BUSINESS_HOURS;

describe("Phase 3 WhatsApp settings", () => {
  it("defaults to Mon-Fri 08:00-17:00 Africa/Lagos with round-robin + after-hours reply", () => {
    const settings = normalizeWhatsAppSettings(null);
    expect(settings.assignment).toBe("round_robin");
    expect(settings.businessHours).toEqual({
      days: [1, 2, 3, 4, 5],
      start: "08:00",
      end: "17:00",
      timezone: "Africa/Lagos",
    });
    expect(settings.afterHoursAutoReply).toBe(true);
    expect(settings.afterHoursMessage).toBe(
      DEFAULT_WHATSAPP_AFTER_HOURS_MESSAGE,
    );
  });

  it("normalises invalid values and validates timezones", () => {
    expect(isValidTimeZone("Africa/Lagos")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    const settings = normalizeWhatsAppSettings({
      assignment: "bogus",
      businessHours: {
        days: [1, 1, 9, -1, 5],
        start: "25:00",
        end: "17:00",
        timezone: "Not/AZone",
      },
      afterHoursMessage: "  Closed now  ",
      afterHoursAutoReply: false,
    });
    expect(settings.assignment).toBe("round_robin");
    expect(settings.businessHours).toEqual({
      days: [1, 5],
      start: "08:00",
      end: "17:00",
      timezone: "Africa/Lagos",
    });
    expect(settings.afterHoursMessage).toBe("Closed now");
    expect(settings.afterHoursAutoReply).toBe(false);
  });

  it("merges partial updates without discarding other fields", () => {
    const merged = mergeWhatsAppSettings(
      { assignment: "round_robin", afterHoursMessage: "Old" },
      {
        assignment: "manual",
        businessHours: { start: "09:00" },
      },
    );
    expect(merged.assignment).toBe("manual");
    expect(merged.businessHours.start).toBe("09:00");
    expect(merged.businessHours.end).toBe("17:00");
    expect(merged.businessHours.days).toEqual([1, 2, 3, 4, 5]);
    expect(merged.businessHours.timezone).toBe("Africa/Lagos");
    expect(merged.afterHoursMessage).toBe("Old");
  });
});

describe("Phase 3 business hours (Africa/Lagos)", () => {
  it("uses the tenant timezone clock", () => {
    // 2026-01-05 is a Monday. 07:00 UTC = 08:00 in Lagos (UTC+1).
    expect(zonedClock(new Date("2026-01-05T07:00:00Z"), "Africa/Lagos")).toEqual({
      weekday: 1,
      minutes: 8 * 60,
    });
  });

  it("is open at inclusive start and closed at exclusive end", () => {
    expect(
      isWithinBusinessHours(new Date("2026-01-05T07:00:00Z"), HOURS),
    ).toBe(true);
    expect(
      isWithinBusinessHours(new Date("2026-01-05T06:59:59Z"), HOURS),
    ).toBe(false);
    expect(
      isWithinBusinessHours(new Date("2026-01-05T15:59:59Z"), HOURS),
    ).toBe(true);
    expect(
      isWithinBusinessHours(new Date("2026-01-05T16:00:00Z"), HOURS),
    ).toBe(false);
  });

  it("is closed on weekends", () => {
    // 2026-01-03 Saturday, 2026-01-04 Sunday at 10:00 Lagos.
    expect(
      isWithinBusinessHours(new Date("2026-01-03T09:00:00Z"), HOURS),
    ).toBe(false);
    expect(
      isWithinBusinessHours(new Date("2026-01-04T09:00:00Z"), HOURS),
    ).toBe(false);
  });

  it("supports overnight windows", () => {
    const overnight = {
      days: [1, 2, 3, 4, 5],
      start: "22:00",
      end: "06:00",
      timezone: "Africa/Lagos",
    };
    // Monday 23:00 Lagos -> Monday's overnight shift.
    expect(
      isWithinBusinessHours(new Date("2026-01-05T22:00:00Z"), overnight),
    ).toBe(true);
    // Tuesday 05:00 Lagos -> Monday's shift continues past midnight.
    expect(
      isWithinBusinessHours(new Date("2026-01-06T04:00:00Z"), overnight),
    ).toBe(true);
    // Tuesday 06:00 Lagos -> exact end is closed.
    expect(
      isWithinBusinessHours(new Date("2026-01-06T05:00:00Z"), overnight),
    ).toBe(false);
    // Monday 05:00 Lagos -> Sunday not in days, so closed.
    expect(
      isWithinBusinessHours(new Date("2026-01-05T04:00:00Z"), overnight),
    ).toBe(false);
  });
});

describe("Phase 3 assignment engine", () => {
  const online = ["user-c", "user-a", "user-b"];

  it("selects deterministic round-robin candidates in sorted order", () => {
    expect(selectRoundRobinCandidate([], null)).toBeNull();
    expect(selectRoundRobinCandidate(online, null)).toBe("user-a");
    expect(selectRoundRobinCandidate(online, "user-a")).toBe("user-b");
    expect(selectRoundRobinCandidate(online, "user-b")).toBe("user-c");
    expect(selectRoundRobinCandidate(online, "user-c")).toBe("user-a");
    expect(selectRoundRobinCandidate(["user-a", "user-a"], null)).toBe("user-a");
  });

  it("assigns to an online agent inside business hours", () => {
    const decision = decideWhatsAppAssignment({
      strategy: "round_robin",
      businessHours: HOURS,
      onlineAgentIds: online,
      lastAssignedUserId: "user-a",
      afterHoursMessage: "Out of hours",
      now: new Date("2026-01-05T09:00:00Z"),
    });
    expect(decision).toMatchObject({
      outcome: "assigned",
      reason: "assigned",
      assigneeId: "user-b",
      withinBusinessHours: true,
      alertSupervisors: false,
      afterHoursReply: null,
    });
  });

  it("leaves unassigned + alerts supervisors when no eligible agent is online", () => {
    const decision = decideWhatsAppAssignment({
      strategy: "round_robin",
      businessHours: HOURS,
      onlineAgentIds: [],
      afterHoursMessage: "Out of hours",
      now: new Date("2026-01-05T09:00:00Z"),
    });
    expect(decision).toMatchObject({
      outcome: "unassigned",
      reason: "no_online_agent",
      assigneeId: null,
      alertSupervisors: true,
      afterHoursReply: null,
    });
  });

  it("manual mode never auto-assigns inside business hours", () => {
    const decision = decideWhatsAppAssignment({
      strategy: "manual",
      businessHours: HOURS,
      onlineAgentIds: online,
      afterHoursMessage: "Out of hours",
      now: new Date("2026-01-05T09:00:00Z"),
    });
    expect(decision).toMatchObject({
      outcome: "unassigned",
      reason: "manual_mode",
      assigneeId: null,
      alertSupervisors: false,
    });
  });

  it("after hours auto-replies and alerts supervisors even with online agents", () => {
    const decision = decideWhatsAppAssignment({
      strategy: "round_robin",
      businessHours: HOURS,
      onlineAgentIds: online,
      afterHoursMessage: "We are closed for now.",
      now: new Date("2026-01-05T20:00:00Z"),
    });
    expect(decision).toMatchObject({
      outcome: "unassigned",
      reason: "after_hours",
      assigneeId: null,
      withinBusinessHours: false,
      afterHoursReply: "We are closed for now.",
      alertSupervisors: true,
    });
  });

  it("honours afterHoursAutoReply=false and empty messages", () => {
    const disabled = decideWhatsAppAssignment({
      strategy: "round_robin",
      businessHours: HOURS,
      onlineAgentIds: online,
      afterHoursMessage: "Closed",
      afterHoursAutoReply: false,
      now: new Date("2026-01-05T20:00:00Z"),
    });
    expect(disabled.afterHoursReply).toBeNull();
    const empty = decideWhatsAppAssignment({
      strategy: "round_robin",
      businessHours: HOURS,
      onlineAgentIds: online,
      afterHoursMessage: "   ",
      now: new Date("2026-01-05T20:00:00Z"),
    });
    expect(empty.afterHoursReply).toBeNull();
  });
});

describe("Phase 3 active conversation + presence helpers", () => {
  const connectionId = "11111111-1111-4111-8111-111111111111";
  const ticketId = "22222222-2222-4222-8222-222222222222";

  it("treats open/pending as active and resolved/closed as inactive", () => {
    expect(isActiveTicketStage("open")).toBe(true);
    expect(isActiveTicketStage("pending")).toBe(true);
    expect(isActiveTicketStage("resolved")).toBe(false);
    expect(isActiveTicketStage("closed")).toBe(false);
  });

  it("extracts a tenant-scoped conversation key from WhatsApp ticket metadata", () => {
    expect(normalizeWaId("+234 801-234-5678")).toBe("2348012345678");
    expect(
      whatsAppConversationKeyFromTicket({
        metadata: {
          whatsappConnectionId: connectionId,
          whatsappWaId: "+234 801 234 5678",
        },
      }),
    ).toEqual({ connectionId, waId: "2348012345678" });
    expect(
      whatsAppConversationKeyFromTicket({
        metadata: { whatsappConnectionId: "not-a-uuid", whatsappWaId: "1" },
      }),
    ).toBeNull();
    expect(
      whatsAppConversationKeyFromTicket({
        metadata: { whatsappConnectionId: connectionId, whatsappWaId: "" },
      }),
    ).toBeNull();
    void ticketId;
  });

  it("filters presence peers by TTL and excludes self", () => {
    const now = 1_000_000;
    const rows: PresencePeer[] = [
      { userId: "me", name: "Me", replying: true, lastSeenAt: now },
      {
        userId: "b",
        name: "Bola",
        replying: true,
        lastSeenAt: now - 5_000,
      },
      {
        userId: "a",
        name: "Ada",
        replying: false,
        lastSeenAt: now - 1_000,
      },
      {
        userId: "old",
        name: "Old",
        replying: true,
        lastSeenAt: now - PRESENCE_TTL_MS - 1,
      },
    ];
    expect(filterActivePeers(rows, "me", now).map((p) => p.userId)).toEqual([
      "a",
      "b",
    ]);
    expect(activeReplyingPeer(rows, "me", now)?.userId).toBe("b");
    expect(activeReplyingPeer(rows, "b", now)?.userId).toBe("me");
    expect(
      activeReplyingPeer(
        [
          {
            userId: "stale",
            name: "Stale",
            replying: true,
            lastSeenAt: now - PRESENCE_TTL_MS - 1,
          },
        ],
        "me",
        now,
      ),
    ).toBeNull();
  });
});

