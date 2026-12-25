/**
 * Public REST API scopes - pure and client-safe so the Settings UI
 * can render the scope picker from the same catalogue the server validates.
 *
 * Each scope maps 1:1 onto a permission code. An API key's effective actor is
 * its creator's live actor intersected with the key's scopes, so a key can
 * never exceed either the key's grant or the creator's current RBAC rights.
 */
import type { Actor } from "@/lib/authz/policy";
import { ServiceError } from "@/lib/services/errors";

export const API_SCOPES = {
  "ticket.view": {
    label: "Read tickets",
    description: "List tickets, read ticket details, messages and timelines",
  },
  "ticket.create": {
    label: "Create tickets",
    description: "Create new tickets",
  },
  "ticket.update": {
    label: "Update tickets",
    description:
      "Change subject, priority, pause/resume (pending/open), type, category, tags and custom fields",
  },
  "ticket.assign": {
    label: "Assign tickets",
    description: "Set or clear a ticket's assignee or group",
  },
  "ticket.close": {
    label: "Resolve / close tickets",
    description: "Resolve, close or reopen tickets",
  },
  "ticket.reply": {
    label: "Reply to customers",
    description:
      "Post public replies (sends email to the customer when one is on file)",
  },
  "ticket.note": {
    label: "Add internal notes",
    description: "Post internal notes on tickets",
  },
  "ticket.transfer": {
    label: "Transfer tickets",
    description: "Transfer tickets between departments and groups",
  },
} as const;

export type ApiScope = keyof typeof API_SCOPES;

export const API_SCOPE_CODES = Object.keys(API_SCOPES) as ApiScope[];

export const API_SCOPE_LIST: Array<{
  code: ApiScope;
  label: string;
  description: string;
}> = API_SCOPE_CODES.map((code) => ({ code, ...API_SCOPES[code] }));

export function isApiScope(value: string): value is ApiScope {
  return Object.prototype.hasOwnProperty.call(API_SCOPES, value);
}

/**
 * Validate, de-duplicate and canonically order a scope list. Returns null when
 * the input is not a non-empty array containing only known scope codes.
 */
export function normalizeApiScopes(input: unknown): ApiScope[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  if (!input.every((v): v is string => typeof v === "string" && isApiScope(v)))
    return null;
  const set = new Set<ApiScope>(input as ApiScope[]);
  return API_SCOPE_CODES.filter((code) => set.has(code));
}

/**
 * Intersect an actor's permissions with the API key's scopes. Assignment
 * scopes (own / group / department / tenant), restricted-department membership
 * and group memberships are preserved, so ticket-level checks keep applying.
 */
export function scopedActor(actor: Actor, scopes: readonly string[]): Actor {
  const allowed = new Set(scopes);
  const assignments = actor.assignments
    .map((a) => ({
      ...a,
      permissions: a.permissions.filter((p) => allowed.has(p)),
    }))
    .filter((a) => a.permissions.length > 0);
  const permissions = new Set<string>();
  for (const a of assignments)
    for (const p of a.permissions) permissions.add(p);
  return { ...actor, assignments, permissions };
}

/**
 * Require the key's effective actor to hold every listed scope. Throws
 * `insufficient_scope` (403) so API responses distinguish a key that lacks a
 * scope from one that is not allowed to touch a specific resource.
 */
export function assertApiScopes(
  actor: Actor,
  required: readonly ApiScope[],
): void {
  for (const scope of required) {
    if (!actor.permissions.has(scope)) {
      throw new ServiceError(
        403,
        `This API key is missing the "${scope}" scope`,
        "insufficient_scope",
      );
    }
  }
}
