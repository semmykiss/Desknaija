/**
 * workflow step registry (pure, no DB).
 *
 * Every step type the builder offers is declared here with its config shape,
 * validation and a human-readable description. The service layer adds the
 * DB-existence checks (user/team/department must exist in the tenant); this
 * module only validates structure and value domains.
 */
import type { WorkflowStep } from "@/lib/db/schema";

export const MAX_WORKFLOW_STEPS = 12;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const STATUSES = ["open", "pending", "resolved", "closed"] as const;

export const WORKFLOW_STEP_TYPES = [
  "assign_least_loaded",
  "assign_user",
  "assign_team",
  "set_priority",
  "set_status",
  "set_type",
  "set_department",
  "set_group",
  "add_tag",
  "notify_team",
  "notify_users",
  "internal_note",
  "auto_reply",
  "create_approval",
] as const;

export type WorkflowStepType = (typeof WORKFLOW_STEP_TYPES)[number];

export const STEP_LABELS: Record<WorkflowStepType, string> = {
  assign_least_loaded: "Assign to least-loaded agent",
  assign_user: "Assign to agent",
  assign_team: "Assign to group",
  set_priority: "Set priority",
  set_status: "Set status",
  set_type: "Set type",
  set_department: "Move to department",
  set_group: "Move to group",
  add_tag: "Add tag",
  notify_team: "Notify assignee / group",
  notify_users: "Notify selected people",
  internal_note: "Add internal note",
  auto_reply: "Email the customer",
  create_approval: "Request an approval",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown, field: string, max: number): string | null {
  if (typeof value !== "string") return `${field} must be a string`;
  const trimmed = value.trim();
  if (!trimmed) return `${field} is required`;
  if (trimmed.length > max) return `${field} must be at most ${max} characters`;
  return null;
}

function uuidOrError(value: unknown, field: string): string | null {
  if (typeof value !== "string" || !UUID_RE.test(value))
    return `${field} must be a valid id`;
  return null;
}

export type StepValidation =
  { ok: true; step: WorkflowStep } | { ok: false; error: string };

/** Validate + normalise one builder step. `allowedStatuses` defaults to built-ins. */
export function validateWorkflowStep(
  input: unknown,
  allowedStatuses: readonly string[] = STATUSES,
): StepValidation {
  if (!isRecord(input))
    return { ok: false, error: "Each step must be an object" };
  const type = typeof input.type === "string" ? input.type : "";
  if (!WORKFLOW_STEP_TYPES.includes(type as WorkflowStepType)) {
    return { ok: false, error: `Unknown step type '${type || "(none)"}'` };
  }

  switch (type as WorkflowStepType) {
    case "assign_least_loaded": {
      if (
        input.teamId === undefined ||
        input.teamId === null ||
        input.teamId === ""
      ) {
        return { ok: true, step: { type: "assign_least_loaded" } };
      }
      const err = uuidOrError(input.teamId, "teamId");
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: {
              type: "assign_least_loaded",
              teamId: input.teamId as string,
            },
          };
    }
    case "assign_user": {
      const err = uuidOrError(input.userId, "userId");
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: { type: "assign_user", userId: input.userId as string },
          };
    }
    case "assign_team": {
      const err = uuidOrError(input.teamId, "teamId");
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: { type: "assign_team", teamId: input.teamId as string },
          };
    }
    case "set_priority": {
      if (
        typeof input.priority !== "string" ||
        !PRIORITIES.includes(input.priority as (typeof PRIORITIES)[number])
      ) {
        return {
          ok: false,
          error: "priority must be low, medium, high or urgent",
        };
      }
      return {
        ok: true,
        step: { type: "set_priority", priority: input.priority },
      };
    }
    case "set_status": {
      if (
        typeof input.status !== "string" ||
        !allowedStatuses.includes(input.status)
      ) {
        return {
          ok: false,
          error: "status must be an active ticket status key",
        };
      }
      return { ok: true, step: { type: "set_status", status: input.status } };
    }
    case "set_type": {
      const err = str(input.ticketType, "ticketType", 60);
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: {
              type: "set_type",
              ticketType: (input.ticketType as string).trim(),
            },
          };
    }
    case "set_department": {
      const err = uuidOrError(input.departmentId, "departmentId");
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: {
              type: "set_department",
              departmentId: input.departmentId as string,
            },
          };
    }
    case "set_group": {
      const err = uuidOrError(input.teamId, "teamId");
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: { type: "set_group", teamId: input.teamId as string },
          };
    }
    case "add_tag": {
      const err = str(input.tag, "tag", 50);
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: { type: "add_tag", tag: (input.tag as string).trim() },
          };
    }
    case "notify_team":
      return { ok: true, step: { type: "notify_team" } };
    case "notify_users": {
      const raw = input.userIds;
      if (!Array.isArray(raw) || raw.length === 0)
        return { ok: false, error: "userIds must be a non-empty list" };
      if (raw.length > 20)
        return { ok: false, error: "userIds must list at most 20 people" };
      for (const id of raw) {
        const err = uuidOrError(id, "userIds entry");
        if (err) return { ok: false, error: err };
      }
      return {
        ok: true,
        step: { type: "notify_users", userIds: raw as string[] },
      };
    }
    case "internal_note": {
      const err = str(input.text, "text", 1000);
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: {
              type: "internal_note",
              text: (input.text as string).trim(),
            },
          };
    }
    case "auto_reply": {
      const err = str(input.text, "text", 2000);
      return err
        ? { ok: false, error: err }
        : {
            ok: true,
            step: { type: "auto_reply", text: (input.text as string).trim() },
          };
    }
    case "create_approval": {
      const err = str(input.title, "title", 200);
      if (err) return { ok: false, error: err };
      const step: WorkflowStep = {
        type: "create_approval",
        title: (input.title as string).trim(),
      };
      if (
        input.amount !== undefined &&
        input.amount !== null &&
        input.amount !== ""
      ) {
        const amount = Number(input.amount);
        if (!Number.isFinite(amount) || amount < 0)
          return { ok: false, error: "amount must be a positive number" };
        if (amount > 9999999999.99)
          return { ok: false, error: "amount is too large" };
        (step as { amount?: number | null }).amount =
          Math.round(amount * 100) / 100;
      }
      return { ok: true, step };
    }
    default:
      return { ok: false, error: "Unknown step type" };
  }
}

export type StepsValidation =
  { ok: true; steps: WorkflowStep[] } | { ok: false; error: string };

/** Validate + normalise the ordered step list of a workflow. */
export function validateWorkflowSteps(
  input: unknown,
  allowedStatuses: readonly string[] = STATUSES,
): StepsValidation {
  if (!Array.isArray(input))
    return { ok: false, error: "steps must be a list" };
  if (input.length === 0)
    return { ok: false, error: "A workflow needs at least one step" };
  if (input.length > MAX_WORKFLOW_STEPS)
    return {
      ok: false,
      error: `A workflow holds at most ${MAX_WORKFLOW_STEPS} steps`,
    };
  const steps: WorkflowStep[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const result = validateWorkflowStep(input[i], allowedStatuses);
    if (!result.ok)
      return { ok: false, error: `Step ${i + 1}: ${result.error}` };
    steps.push(result.step);
  }
  return { ok: true, steps };
}

/** Human-readable summary for lists, audit details and the UI. */
export function describeWorkflowStep(step: WorkflowStep): string {
  switch (step.type) {
    case "assign_least_loaded":
      return step.teamId
        ? "Assign to least-loaded agent in the group"
        : "Assign to least-loaded agent";
    case "assign_user":
      return "Assign to a specific agent";
    case "assign_team":
      return "Assign to a group";
    case "set_priority":
      return `Set priority to ${step.priority}`;
    case "set_status":
      return `Set status to ${step.status}`;
    case "set_type":
      return `Set type to ${step.ticketType}`;
    case "set_department":
      return "Move to another department";
    case "set_group":
      return "Move to another group";
    case "add_tag":
      return `Add tag "${step.tag}"`;
    case "notify_team":
      return "Notify the assignee / group";
    case "notify_users":
      return `Notify ${step.userIds.length} ${step.userIds.length === 1 ? "person" : "people"}`;
    case "internal_note":
      return `Add internal note: "${step.text.slice(0, 60)}${step.text.length > 60 ? "…" : ""}"`;
    case "auto_reply":
      return `Email the customer: "${step.text.slice(0, 60)}${step.text.length > 60 ? "…" : ""}"`;
    case "create_approval":
      return `Request approval "${step.title}"${step.amount != null ? ` (up to ${step.amount})` : ""}`;
    default:
      return "Unknown step";
  }
}
