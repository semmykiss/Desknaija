/**
 * Phase 1a — SLA alert planner unit tests.
 * Pure logic: no DB, no clock mocking beyond injected `now`.
 */
import { describe, expect, it } from "vitest";
import { planSlaAlerts } from "@/lib/services/sla-monitor";

const T0 = new Date("2026-12-18T09:00:00.000Z"); // a Friday, inside WAT business hours
const at = (secondsAfter: number) => new Date(T0.getTime() + secondsAfter * 1000);

function openTicket(overrides: Partial<Parameters<typeof planSlaAlerts>[0]> = {}) {
  return {
    status: "open",
    createdAt: T0,
    dueAt: new Date(T0.getTime() + 60_000), // resolution window: 60s
    firstResponseAt: null,
    firstResponseDueAt: new Date(T0.getTime() + 60_000), // first-response window: 60s
    ...overrides,
  };
}

describe("planSlaAlerts", () => {
  it("fires nothing while most of the window remains", () => {
    expect(planSlaAlerts(openTicket(), at(10))).toEqual([]);
    expect(planSlaAlerts(openTicket(), at(44))).toEqual([]); // 16/60 = 26.7% left
  });

  it("fires at-risk exactly at the 25% threshold and just past it", () => {
    // 15/60 = 25% left → at risk
    expect(planSlaAlerts(openTicket(), at(45))).toEqual(["fr_at_risk", "res_at_risk"]);
    // 12/60 = 20% left → still at risk (same kinds, deduped by the ledger)
    expect(planSlaAlerts(openTicket(), at(48))).toEqual(["fr_at_risk", "res_at_risk"]);
  });

  it("respects a custom at-risk percentage", () => {
    // 50% window left, threshold 0.5 → fires
    expect(planSlaAlerts(openTicket(), at(30), 0.5)).toEqual(["fr_at_risk", "res_at_risk"]);
    // 40% left with default 25% → does not fire
    expect(planSlaAlerts(openTicket(), at(36))).toEqual([]);
  });

  it("reports breach (not at-risk) once a deadline has passed", () => {
    expect(planSlaAlerts(openTicket(), at(61))).toEqual(["fr_breached", "res_breached"]);
    expect(planSlaAlerts(openTicket(), at(3600))).toEqual(["fr_breached", "res_breached"]);
  });

  it("tracks first-response and resolution windows independently", () => {
    const ticket = openTicket({
      firstResponseDueAt: new Date(T0.getTime() + 30_000), // fr window 30s
      dueAt: new Date(T0.getTime() + 120_000), // res window 120s
    });
    // t=20s: fr 10/30 = 33% left → nothing; res 100/120 = 83% left → nothing
    expect(planSlaAlerts(ticket, at(20))).toEqual([]);
    // t=25s: fr 5/30 = 16.7% → fr_at_risk; res 95/120 = 79% → nothing
    expect(planSlaAlerts(ticket, at(25))).toEqual(["fr_at_risk"]);
    // t=31s: fr breached; res still fine
    expect(planSlaAlerts(ticket, at(31))).toEqual(["fr_breached"]);
    // t=100s: res 20/120 = 16.7% → res_at_risk; fr already breached (still reported)
    expect(planSlaAlerts(ticket, at(100))).toEqual(["fr_breached", "res_at_risk"]);
    // t=121s: both breached
    expect(planSlaAlerts(ticket, at(121))).toEqual(["fr_breached", "res_breached"]);
  });

  it("never warns about first response after the agent has responded", () => {
    const ticket = openTicket({ firstResponseAt: new Date(T0.getTime() + 5_000) });
    expect(planSlaAlerts(ticket, at(45))).toEqual(["res_at_risk"]);
    expect(planSlaAlerts(ticket, at(61))).toEqual(["res_breached"]);
  });

  it("pauses for pending tickets (clock stopped)", () => {
    expect(planSlaAlerts(openTicket({ status: "pending" }), at(3600))).toEqual([]);
  });

  it("is final for resolved/closed tickets", () => {
    expect(planSlaAlerts(openTicket({ status: "resolved" }), at(3600))).toEqual([]);
    expect(planSlaAlerts(openTicket({ status: "closed" }), at(3600))).toEqual([]);
  });

  it("handles tickets with no SLA deadlines at all", () => {
    expect(planSlaAlerts(openTicket({ dueAt: null, firstResponseDueAt: null }), at(3600))).toEqual([]);
  });

  it("handles a zero-length window without dividing by zero", () => {
    const ticket = openTicket({ dueAt: T0, firstResponseDueAt: T0 });
    // one second later: past both deadlines → breached
    expect(planSlaAlerts(ticket, at(1))).toEqual(["fr_breached", "res_breached"]);
    // exactly at the deadline: not past it yet, and a zero window never reports at-risk
    expect(planSlaAlerts(ticket, at(0))).toEqual([]);
  });
});
