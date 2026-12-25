/**
 * workflow condition evaluation (pure, no DB).
 *
 * Conditions are nested groups: `{ match: "all" | "any", rules: [...] }` where
 * a rule is `{ field, op, value }` or another nested group. String comparison
 * is case-insensitive, matching the legacy automation-rule behaviour. The
 * `tag` field has multi-value semantics: `is`/`contains`/`in` match when ANY
 * tag matches, `is_not`/`not_contains` when NO tag matches.
 */
import type {
  WorkflowConditionGroup,
  WorkflowConditionRule,
} from "@/lib/db/schema";

export const WORKFLOW_CONDITION_FIELDS = [
  "priority",
  "channel",
  "subject",
  "body",
  "type",
  "tag",
  "status",
  "customerCompany",
  "customerEmailDomain",
] as const;

export const WORKFLOW_CONDITION_OPS = [
  "is",
  "is_not",
  "contains",
  "not_contains",
  "in",
] as const;

export type WorkflowContext = {
  subject: string;
  body: string;
  priority: string;
  channel: string;
  type: string;
  status: string;
  tags: string[];
  customerEmail?: string | null;
  customerCompany?: string | null;
};

export const MAX_CONDITION_DEPTH = 3;
export const MAX_RULES_PER_GROUP = 20;
export const MAX_TOTAL_RULES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isGroup(value: unknown): value is WorkflowConditionGroup {
  return (
    isRecord(value) && Array.isArray((value as WorkflowConditionGroup).rules)
  );
}

export function fieldValue(
  field: WorkflowConditionRule["field"],
  ctx: WorkflowContext,
): string {
  switch (field) {
    case "priority":
      return ctx.priority;
    case "channel":
      return ctx.channel;
    case "subject":
      return ctx.subject;
    case "body":
      return ctx.body;
    case "type":
      return ctx.type;
    case "status":
      return ctx.status;
    case "customerCompany":
      return ctx.customerCompany ?? "";
    case "customerEmailDomain":
      return (ctx.customerEmail ?? "").split("@")[1] ?? "";
    default:
      return "";
  }
}

function matchTag(rule: WorkflowConditionRule, ctx: WorkflowContext): boolean {
  const tags = ctx.tags.map((t) => String(t ?? "").toLowerCase());
  const expected = (rule.value ?? "").toLowerCase();
  switch (rule.op) {
    case "is":
      return tags.includes(expected);
    case "is_not":
      return !tags.includes(expected);
    case "contains":
      return tags.some((t) => t.includes(expected));
    case "not_contains":
      return !tags.some((t) => t.includes(expected));
    case "in":
      return expected
        .split(",")
        .map((s) => s.trim())
        .some((v) => tags.includes(v));
    default:
      return false;
  }
}

export function evaluateWorkflowConditionRule(
  rule: WorkflowConditionRule,
  ctx: WorkflowContext,
): boolean {
  if (rule.field === "tag") return matchTag(rule, ctx);
  const actual = fieldValue(rule.field, ctx).toLowerCase();
  const expected = (rule.value ?? "").toLowerCase();
  switch (rule.op) {
    case "is":
      return actual === expected;
    case "is_not":
      return actual !== expected;
    case "contains":
      return expected === "" ? true : actual.includes(expected);
    case "not_contains":
      return !actual.includes(expected);
    case "in":
      return expected
        .split(",")
        .map((s) => s.trim())
        .includes(actual);
    default:
      return false;
  }
}

/** Evaluate a (possibly nested) condition group. A null/empty group matches everything. */
export function evaluateWorkflowConditions(
  group: WorkflowConditionGroup | null | undefined,
  ctx: WorkflowContext,
): boolean {
  if (!group || !Array.isArray(group.rules) || group.rules.length === 0)
    return true;
  const results = group.rules.map((rule) =>
    isGroup(rule)
      ? evaluateWorkflowConditions(rule, ctx)
      : evaluateWorkflowConditionRule(rule, ctx),
  );
  return group.match === "any" ? results.some(Boolean) : results.every(Boolean);
}

export type ConditionValidation =
  { ok: true; group: WorkflowConditionGroup } | { ok: false; error: string };

/** Validate + normalise a user-supplied condition group (API input). */
export function validateWorkflowConditionGroup(
  input: unknown,
): ConditionValidation {
  let total = 0;
  const walk = (
    value: unknown,
    depth: number,
  ): WorkflowConditionGroup | string => {
    if (depth > MAX_CONDITION_DEPTH)
      return `Condition groups nest at most ${MAX_CONDITION_DEPTH} levels deep`;
    if (!isGroup(value)) return "Each condition group needs a rules list";
    const match =
      value.match === "any" ? "any" : value.match === "all" ? "all" : null;
    if (!match) return "Condition group match must be 'all' or 'any'";
    const rules = value.rules;
    if (!Array.isArray(rules) || rules.length === 0)
      return "Condition groups need at least one rule";
    if (rules.length > MAX_RULES_PER_GROUP)
      return `A condition group holds at most ${MAX_RULES_PER_GROUP} rules`;
    const out: WorkflowConditionGroup["rules"] = [];
    for (const rule of rules) {
      total += 1;
      if (total > MAX_TOTAL_RULES)
        return `A workflow holds at most ${MAX_TOTAL_RULES} conditions in total`;
      if (isGroup(rule)) {
        const nested = walk(rule, depth + 1);
        if (typeof nested === "string") return nested;
        out.push(nested);
        continue;
      }
      if (!isRecord(rule)) return "Conditions must be objects";
      const field = typeof rule.field === "string" ? rule.field : "";
      if (
        !WORKFLOW_CONDITION_FIELDS.includes(
          field as WorkflowConditionRule["field"],
        )
      ) {
        return `Unknown condition field '${field || "(none)"}'`;
      }
      const op = typeof rule.op === "string" ? rule.op : "";
      if (!WORKFLOW_CONDITION_OPS.includes(op as WorkflowConditionRule["op"])) {
        return `Unknown condition operator '${op || "(none)"}'`;
      }
      if (typeof rule.value !== "string")
        return "Condition value must be a string";
      if (rule.value.length > 300)
        return "Condition value must be at most 300 characters";
      out.push({
        field: field as WorkflowConditionRule["field"],
        op: op as WorkflowConditionRule["op"],
        value: rule.value,
      });
    }
    return { match, rules: out };
  };

  if (input === null || input === undefined)
    return { ok: true, group: { match: "all", rules: [] } };
  const result = walk(input, 1);
  if (typeof result === "string") return { ok: false, error: result };
  if (result.rules.length === 0)
    return { ok: true, group: { match: "all", rules: [] } };
  return { ok: true, group: result };
}

const FIELD_LABELS: Record<string, string> = {
  priority: "Priority",
  channel: "Channel",
  subject: "Subject",
  body: "Description",
  type: "Type",
  tag: "Tag",
  status: "Status",
  customerCompany: "Customer company",
  customerEmailDomain: "Customer email domain",
};

const OP_LABELS: Record<string, string> = {
  is: "is",
  is_not: "is not",
  contains: "contains",
  not_contains: "does not contain",
  in: "is one of",
};

function describeRule(rule: WorkflowConditionRule): string {
  return `${FIELD_LABELS[rule.field] ?? rule.field} ${OP_LABELS[rule.op] ?? rule.op} "${rule.value}"`;
}

/** Human-readable summary for lists, audit details and the UI. */
export function describeWorkflowConditions(
  group: WorkflowConditionGroup | null | undefined,
): string {
  if (!group || !group.rules?.length) return "All tickets";
  const parts = group.rules.map((rule) =>
    isGroup(rule)
      ? `(${describeWorkflowConditions(rule)})`
      : describeRule(rule),
  );
  return parts.join(group.match === "any" ? " or " : " and ");
}
