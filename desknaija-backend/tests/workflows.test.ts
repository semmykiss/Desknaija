/**
 * Phase 2g - workflow builder + approvals unit tests (pure modules, no DB).
 */
import { describe, expect, it } from "vitest";
import {
  describeWorkflowConditions,
  evaluateWorkflowConditionRule,
  evaluateWorkflowConditions,
  validateWorkflowConditionGroup,
  type WorkflowContext,
} from "@/lib/workflows/conditions";
import {
  describeWorkflowStep,
  MAX_WORKFLOW_STEPS,
  validateWorkflowStep,
  validateWorkflowSteps,
} from "@/lib/workflows/steps";
import { isApprovalExpired } from "@/lib/workflows/approvals";
import type { WorkflowConditionGroup } from "@/lib/db/schema";

const ctx: WorkflowContext = {
  subject: "URGENT: payment gateway down",
  body: "Customers cannot check out since 09:00.",
  priority: "urgent",
  channel: "email",
  type: "incident",
  status: "open",
  tags: ["vip", "billing"],
  customerEmail: "ada@acme.test",
  customerCompany: "Acme Ltd",
};

describe("workflow condition evaluation", () => {
  it("matches everything for null/empty groups", () => {
    expect(evaluateWorkflowConditions(null, ctx)).toBe(true);
    expect(evaluateWorkflowConditions({ match: "all", rules: [] }, ctx)).toBe(true);
  });

  it("applies all/any semantics case-insensitively", () => {
    const group: WorkflowConditionGroup = {
      match: "all",
      rules: [
        { field: "priority", op: "is", value: "URGENT" },
        { field: "channel", op: "is", value: "email" },
      ],
    };
    expect(evaluateWorkflowConditions(group, ctx)).toBe(true);
    expect(
      evaluateWorkflowConditions(
        { ...group, rules: [...group.rules, { field: "channel", op: "is", value: "whatsapp" }] },
        ctx
      )
    ).toBe(false);
    expect(
      evaluateWorkflowConditions(
        {
          match: "any",
          rules: [
            { field: "channel", op: "is", value: "whatsapp" },
            { field: "priority", op: "is", value: "urgent" },
          ],
        },
        ctx
      )
    ).toBe(true);
  });

  it("supports every comparison operator", () => {
    const check = (field: any, op: any, value: string, expected: boolean) =>
      expect(evaluateWorkflowConditionRule({ field, op, value } as any, ctx)).toBe(expected);
    check("subject", "contains", "payment gateway", true);
    check("subject", "contains", "shipping", false);
    check("subject", "not_contains", "shipping", true);
    check("body", "is", "Customers cannot check out since 09:00.", true);
    check("body", "is_not", "hello", true);
    check("type", "in", "question,incident", true);
    check("type", "in", "question,feature", false);
    check("customerCompany", "is", "acme ltd", true);
    check("customerEmailDomain", "is", "acme.test", true);
    check("customerEmailDomain", "is", "other.test", false);
  });

  it("gives the tag field multi-value semantics", () => {
    const check = (op: any, value: string, expected: boolean) =>
      expect(evaluateWorkflowConditionRule({ field: "tag", op, value } as any, ctx)).toBe(expected);
    check("is", "VIP", true);
    check("is", "premium", false);
    check("is_not", "premium", true);
    check("is_not", "vip", false);
    check("contains", "bil", true);
    check("not_contains", "ship", true);
    check("in", "premium,vip", true);
    expect(
      evaluateWorkflowConditionRule({ field: "tag", op: "is", value: "x" } as any, { ...ctx, tags: [] })
    ).toBe(false);
    expect(
      evaluateWorkflowConditionRule({ field: "tag", op: "is_not", value: "x" } as any, { ...ctx, tags: [] })
    ).toBe(true);
  });

  it("evaluates nested groups with mixed match modes", () => {
    const group: WorkflowConditionGroup = {
      match: "all",
      rules: [
        { field: "priority", op: "is", value: "urgent" },
        {
          match: "any",
          rules: [
            { field: "channel", op: "is", value: "chat" },
            {
              match: "all",
              rules: [
                { field: "customerEmailDomain", op: "is", value: "acme.test" },
                { field: "tag", op: "is", value: "billing" },
              ],
            },
          ],
        },
      ],
    };
    expect(evaluateWorkflowConditions(group, ctx)).toBe(true);
    const noMatch: WorkflowConditionGroup = {
      ...group,
      rules: [
        group.rules[0],
        {
          match: "any",
          rules: [
            { field: "channel", op: "is", value: "chat" },
            { field: "customerEmailDomain", op: "is", value: "other.test" },
          ],
        },
      ],
    };
    expect(evaluateWorkflowConditions(noMatch, ctx)).toBe(false);
  });
});

describe("workflow condition validation", () => {
  it("normalises a valid group and treats null as 'all tickets'", () => {
    const result = validateWorkflowConditionGroup({
      match: "ANY",
      rules: [{ field: "priority", op: "is", value: " urgent " }],
    });
    // match must be exactly all/any after normalisation; "ANY" is rejected.
    expect(result.ok).toBe(false);

    const ok = validateWorkflowConditionGroup({
      match: "any",
      rules: [{ field: "priority", op: "is", value: "urgent" }],
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.group).toEqual({ match: "any", rules: [{ field: "priority", op: "is", value: "urgent" }] });

    const empty = validateWorkflowConditionGroup(null);
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.group).toEqual({ match: "all", rules: [] });
  });

  it("rejects malformed groups", () => {
    expect(validateWorkflowConditionGroup({ match: "all" }).ok).toBe(false);
    expect(validateWorkflowConditionGroup({ match: "all", rules: [] }).ok).toBe(false);
    expect(validateWorkflowConditionGroup({ match: "all", rules: [{ field: "nope", op: "is", value: "x" }] }).ok).toBe(false);
    expect(validateWorkflowConditionGroup({ match: "all", rules: [{ field: "priority", op: "xx", value: "x" }] }).ok).toBe(false);
    expect(validateWorkflowConditionGroup({ match: "all", rules: [{ field: "priority", op: "is", value: 5 }] }).ok).toBe(false);
    expect(
      validateWorkflowConditionGroup({ match: "all", rules: [{ field: "priority", op: "is", value: "x".repeat(301) }] }).ok
    ).toBe(false);
  });

  it("enforces nesting depth and rule count limits", () => {
    // Three levels of groups is allowed …
    const deep = {
      match: "all",
      rules: [
        {
          match: "all",
          rules: [{ match: "all", rules: [{ field: "priority", op: "is", value: "urgent" }] }],
        },
      ],
    };
    expect(validateWorkflowConditionGroup(deep).ok).toBe(true);

    // … a fourth is not.
    const tooDeep = {
      match: "all",
      rules: [
        {
          match: "all",
          rules: [
            {
              match: "all",
              rules: [{ match: "all", rules: [{ field: "priority", op: "is", value: "urgent" }] }],
            },
          ],
        },
      ],
    };
    expect(validateWorkflowConditionGroup(tooDeep).ok).toBe(false);

    const tooMany = {
      match: "all",
      rules: Array.from({ length: 21 }, () => ({ field: "priority", op: "is", value: "urgent" })),
    };
    expect(validateWorkflowConditionGroup(tooMany).ok).toBe(false);
  });
});

describe("workflow condition descriptions", () => {
  it("describes empty, flat and nested groups", () => {
    expect(describeWorkflowConditions(null)).toBe("All tickets");
    expect(
      describeWorkflowConditions({
        match: "all",
        rules: [
          { field: "priority", op: "is", value: "urgent" },
          { field: "tag", op: "contains", value: "vip" },
        ],
      })
    ).toBe('Priority is "urgent" and Tag contains "vip"');
    expect(
      describeWorkflowConditions({
        match: "any",
        rules: [
          { field: "channel", op: "is", value: "chat" },
          { match: "all", rules: [{ field: "status", op: "is", value: "open" }] },
        ],
      })
    ).toBe('Channel is "chat" or (Status is "open")');
  });
});

describe("workflow step validation", () => {
  it("accepts every step type with a valid config", () => {
    const valid: any[] = [
      { type: "assign_least_loaded" },
      { type: "assign_least_loaded", teamId: "550e8400-e29b-41d4-a716-446655440000" },
      { type: "assign_user", userId: "550e8400-e29b-41d4-a716-446655440000" },
      { type: "assign_team", teamId: "550e8400-e29b-41d4-a716-446655440000" },
      { type: "set_priority", priority: "urgent" },
      { type: "set_status", status: "pending" },
      { type: "set_type", ticketType: "incident" },
      { type: "set_department", departmentId: "550e8400-e29b-41d4-a716-446655440000" },
      { type: "set_group", teamId: "550e8400-e29b-41d4-a716-446655440000" },
      { type: "add_tag", tag: "vip" },
      { type: "notify_team" },
      { type: "notify_users", userIds: ["550e8400-e29b-41d4-a716-446655440000"] },
      { type: "internal_note", text: "checked with billing" },
      { type: "auto_reply", text: "We are on it." },
      { type: "create_approval", title: "Refund over 50,000" },
      { type: "create_approval", title: "Refund", amount: 12.345 },
    ];
    for (const step of valid) {
      const result = validateWorkflowStep(step);
      expect(result.ok, JSON.stringify(step)).toBe(true);
    }
  });

  it("rounds approval amounts and rejects bad ones", () => {
    const result = validateWorkflowStep({ type: "create_approval", title: "Refund", amount: 12.349 });
    expect(result.ok).toBe(true);
    if (result.ok) expect((result.step as any).amount).toBe(12.35);
    expect(validateWorkflowStep({ type: "create_approval", title: "Refund", amount: -1 }).ok).toBe(false);
    expect(validateWorkflowStep({ type: "create_approval", title: "" }).ok).toBe(false);
    expect(validateWorkflowStep({ type: "create_approval", title: "x", amount: "abc" }).ok).toBe(false);
  });

  it("rejects unknown types, missing ids and oversized lists", () => {
    expect(validateWorkflowStep({ type: "explode" }).ok).toBe(false);
    expect(validateWorkflowStep({}).ok).toBe(false);
    expect(validateWorkflowStep("nope").ok).toBe(false);
    expect(validateWorkflowStep({ type: "assign_user", userId: "not-a-uuid" }).ok).toBe(false);
    expect(validateWorkflowStep({ type: "set_priority", priority: "critical" }).ok).toBe(false);
    expect(validateWorkflowStep({ type: "set_status", status: "archived" }).ok).toBe(false);
    expect(validateWorkflowStep({ type: "notify_users", userIds: [] }).ok).toBe(false);
    expect(
      validateWorkflowStep({
        type: "notify_users",
        userIds: Array.from({ length: 21 }, () => "550e8400-e29b-41d4-a716-446655440000"),
      }).ok
    ).toBe(false);
  });

  it("enforces the step list rules", () => {
    expect(validateWorkflowSteps([]).ok).toBe(false);
    expect(validateWorkflowSteps("nope").ok).toBe(false);
    const many = Array.from({ length: MAX_WORKFLOW_STEPS + 1 }, () => ({ type: "notify_team" }));
    expect(validateWorkflowSteps(many).ok).toBe(false);
    const ok = validateWorkflowSteps([{ type: "notify_team" }, { type: "add_tag", tag: "x" }]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.steps).toHaveLength(2);
    const bad = validateWorkflowSteps([{ type: "notify_team" }, { type: "assign_user", userId: "" }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("Step 2");
  });
});

describe("workflow step descriptions", () => {
  it("describes each step type", () => {
    expect(describeWorkflowStep({ type: "assign_least_loaded" })).toContain("least-loaded");
    expect(describeWorkflowStep({ type: "set_priority", priority: "urgent" })).toBe("Set priority to urgent");
    expect(describeWorkflowStep({ type: "set_status", status: "closed" })).toBe("Set status to closed");
    expect(describeWorkflowStep({ type: "set_type", ticketType: "incident" })).toBe("Set type to incident");
    expect(describeWorkflowStep({ type: "add_tag", tag: "vip" })).toBe('Add tag "vip"');
    expect(describeWorkflowStep({ type: "notify_users", userIds: ["a", "b"] })).toBe("Notify 2 people");
    expect(describeWorkflowStep({ type: "create_approval", title: "Refund", amount: 50 })).toContain("Refund");
    expect(describeWorkflowStep({ type: "notify_team" })).toContain("assignee");
  });
});

describe("approval expiry", () => {
  const now = new Date("2026-12-21T12:00:00.000Z");
  it("expires pending requests past their deadline only", () => {
    expect(isApprovalExpired({ status: "pending", expiresAt: new Date("2026-12-21T11:00:00.000Z") }, now)).toBe(true);
    expect(isApprovalExpired({ status: "pending", expiresAt: new Date("2026-12-21T13:00:00.000Z") }, now)).toBe(false);
    expect(isApprovalExpired({ status: "pending", expiresAt: null }, now)).toBe(false);
    expect(isApprovalExpired({ status: "approved", expiresAt: new Date("2026-12-21T11:00:00.000Z") }, now)).toBe(false);
  });
});