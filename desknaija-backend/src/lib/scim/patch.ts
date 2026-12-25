/**
 * SCIM PATCH/PUT payload handling (pure).
 *
 * Identity providers send a small, well-defined set of PATCH operations for
 * users and groups. These helpers normalize that payload into the field
 * changes the provisioning service applies, so the HTTP layer stays thin and
 * the behaviour is unit-testable.
 */

export class ScimPatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScimPatchError";
  }
}

export type ScimPatchOperation = {
  op: "add" | "replace" | "remove";
  path?: string;
  value?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Validate and normalize a SCIM PatchOp request body. */
export function parseScimPatchRequest(body: unknown): ScimPatchOperation[] {
  if (!isRecord(body))
    throw new ScimPatchError("Patch body must be a JSON object");
  const rawOps = body.Operations ?? body.operations;
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    throw new ScimPatchError(
      "Patch body must contain a non-empty Operations array",
    );
  }
  return rawOps.map((raw, index) => {
    if (!isRecord(raw))
      throw new ScimPatchError(`Operations[${index}] must be an object`);
    const op = typeof raw.op === "string" ? raw.op.toLowerCase() : "";
    if (op !== "add" && op !== "replace" && op !== "remove") {
      throw new ScimPatchError(
        `Operations[${index}].op must be add, replace or remove`,
      );
    }
    const path = typeof raw.path === "string" ? raw.path.trim() : undefined;
    if (
      raw.path !== undefined &&
      raw.path !== null &&
      typeof raw.path !== "string"
    ) {
      throw new ScimPatchError(`Operations[${index}].path must be a string`);
    }
    if (op !== "remove" && raw.value === undefined) {
      throw new ScimPatchError(
        `Operations[${index}].value is required for ${op}`,
      );
    }
    return { op, path: path || undefined, value: raw.value };
  });
}

export function parseScimBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
  }
  return null;
}

function normalizePath(path: string | undefined): string {
  if (!path) return "";
  return path
    .trim()
    .replace(/^urn:ietf:params:scim:schemas:core:2\.0:(?:User|Group):/i, "")
    .toLowerCase();
}

/** Expand a path-less operation whose value is an object into per-attribute ops. */
function expandOperation(op: ScimPatchOperation): ScimPatchOperation[] {
  if (op.path) return [op];
  if (!isRecord(op.value)) return [op];
  const out: ScimPatchOperation[] = [];
  for (const [key, value] of Object.entries(op.value)) {
    out.push({ op: op.op, path: key, value });
  }
  return out;
}

function parseNameParts(
  value: unknown,
): { givenName?: string; familyName?: string; formatted?: string } | null {
  if (!isRecord(value)) return null;
  const out: { givenName?: string; familyName?: string; formatted?: string } =
    {};
  if (typeof value.formatted === "string")
    out.formatted = value.formatted.trim();
  if (typeof value.givenName === "string")
    out.givenName = value.givenName.trim();
  if (typeof value.familyName === "string")
    out.familyName = value.familyName.trim();
  return out;
}

function splitDisplayName(name: string): {
  givenName: string;
  familyName: string;
} {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { givenName: parts[0] ?? "", familyName: "" };
  return { givenName: parts[0], familyName: parts.slice(1).join(" ") };
}

function composeName(
  current: string,
  parts: { givenName?: string; familyName?: string; formatted?: string },
): string {
  if (parts.formatted) return parts.formatted;
  const base = splitDisplayName(current);
  const given =
    parts.givenName !== undefined ? parts.givenName : base.givenName;
  const family =
    parts.familyName !== undefined ? parts.familyName : base.familyName;
  return [given, family].filter(Boolean).join(" ").trim() || current;
}

function extractEmail(value: unknown): string | null {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    const records = value.filter(isRecord);
    const primary = records.find((r) => r.primary === true) ?? records[0];
    if (primary && typeof primary.value === "string")
      return primary.value.trim();
    const firstString = value.find((v) => typeof v === "string");
    return typeof firstString === "string" ? firstString.trim() : null;
  }
  if (isRecord(value) && typeof value.value === "string")
    return value.value.trim();
  return null;
}

export type ScimUserState = {
  userName: string;
  displayName: string;
  title: string | null;
  externalId: string | null;
  active: boolean;
};

export type ScimUserPatchResult = {
  state: ScimUserState;
  changedFields: string[];
};

/** Apply SCIM user PATCH operations to a copy of the current user state. */
export function applyUserPatch(
  current: ScimUserState,
  operations: ScimPatchOperation[],
): ScimUserPatchResult {
  const state: ScimUserState = { ...current };
  const changed = new Set<string>();

  const set = <K extends keyof ScimUserState>(
    key: K,
    value: ScimUserState[K],
  ) => {
    if (state[key] !== value) {
      state[key] = value;
      changed.add(key);
    }
  };

  for (const expanded of operations.flatMap(expandOperation)) {
    const path = normalizePath(expanded.path).replace(/\[[^\]]*\]/g, "");
    if (!path)
      throw new ScimPatchError("PATCH operation needs a path or object value");

    if (path === "active") {
      if (expanded.op === "remove")
        throw new ScimPatchError("active cannot be removed");
      const bool = parseScimBool(expanded.value);
      if (bool === null)
        throw new ScimPatchError("active must be true or false");
      set("active", bool);
      continue;
    }
    if (
      path === "username" ||
      path === "emails" ||
      path === "emails.value" ||
      path === "emails[primary eq true].value"
    ) {
      if (expanded.op === "remove")
        throw new ScimPatchError("userName/emails cannot be removed");
      const email = extractEmail(expanded.value);
      if (!email) throw new ScimPatchError("A valid email value is required");
      set("userName", email);
      continue;
    }
    if (path === "displayname") {
      if (expanded.op === "remove")
        throw new ScimPatchError("displayName cannot be removed");
      if (typeof expanded.value !== "string" || !expanded.value.trim())
        throw new ScimPatchError("displayName must be a non-empty string");
      set("displayName", expanded.value.trim());
      continue;
    }
    if (
      path === "name" ||
      path === "name.formatted" ||
      path === "name.givenname" ||
      path === "name.familyname"
    ) {
      if (expanded.op === "remove") continue;
      let next: string | null = null;
      if (path === "name.formatted") {
        if (typeof expanded.value !== "string" || !expanded.value.trim())
          throw new ScimPatchError("name.formatted must be a non-empty string");
        next = expanded.value.trim();
      } else if (path === "name.givenname") {
        if (typeof expanded.value !== "string")
          throw new ScimPatchError("name.givenName must be a string");
        next = composeName(state.displayName, {
          givenName: expanded.value.trim(),
        });
      } else if (path === "name.familyname") {
        if (typeof expanded.value !== "string")
          throw new ScimPatchError("name.familyName must be a string");
        next = composeName(state.displayName, {
          familyName: expanded.value.trim(),
        });
      } else {
        const parts = parseNameParts(expanded.value);
        if (!parts) throw new ScimPatchError("name must be an object");
        next = composeName(state.displayName, parts);
      }
      if (next) set("displayName", next);
      continue;
    }
    if (path === "title") {
      if (expanded.op === "remove") {
        set("title", null);
        continue;
      }
      if (typeof expanded.value !== "string")
        throw new ScimPatchError("title must be a string");
      const next = expanded.value.trim();
      if (next.length > 150)
        throw new ScimPatchError("title must be at most 150 characters");
      set("title", next || null);
      continue;
    }
    if (path === "externalid") {
      if (expanded.op === "remove") {
        set("externalId", null);
        continue;
      }
      if (typeof expanded.value !== "string")
        throw new ScimPatchError("externalId must be a string");
      const next = expanded.value.trim();
      if (next.length > 255)
        throw new ScimPatchError("externalId must be at most 255 characters");
      set("externalId", next || null);
      continue;
    }
    throw new ScimPatchError(`Unsupported PATCH path: ${expanded.path}`);
  }

  return { state, changedFields: [...changed] };
}

/** Convert a SCIM PUT/POST User body into the state the service persists. */
export function parseScimUserInput(body: unknown): ScimUserState {
  if (!isRecord(body))
    throw new ScimPatchError("User body must be a JSON object");
  const userName =
    typeof body.userName === "string" ? body.userName.trim() : "";
  if (!userName) throw new ScimPatchError("userName is required");

  let displayName = "";
  if (typeof body.displayName === "string")
    displayName = body.displayName.trim();
  if (!displayName && isRecord(body.name)) {
    const parts = parseNameParts(body.name);
    displayName =
      parts?.formatted ??
      [parts?.givenName, parts?.familyName].filter(Boolean).join(" ").trim();
  }
  if (!displayName) displayName = userName.split("@")[0];

  let title: string | null = null;
  if (body.title !== undefined && body.title !== null) {
    if (typeof body.title !== "string")
      throw new ScimPatchError("title must be a string");
    title = body.title.trim() || null;
    if (title && title.length > 150)
      throw new ScimPatchError("title must be at most 150 characters");
  }

  let externalId: string | null = null;
  if (body.externalId !== undefined && body.externalId !== null) {
    if (typeof body.externalId !== "string")
      throw new ScimPatchError("externalId must be a string");
    externalId = body.externalId.trim() || null;
    if (externalId && externalId.length > 255)
      throw new ScimPatchError("externalId must be at most 255 characters");
  }

  let active = true;
  if (body.active !== undefined) {
    const bool = parseScimBool(body.active);
    if (bool === null) throw new ScimPatchError("active must be true or false");
    active = bool;
  }

  return { userName, displayName, title, externalId, active };
}

function memberIdFromRecord(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (isRecord(value) && typeof value.value === "string")
    return value.value.trim() || null;
  return null;
}

function extractMemberIds(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map(memberIdFromRecord).filter((v): v is string => Boolean(v));
  const single = memberIdFromRecord(value);
  return single ? [single] : [];
}

function parseMemberFilterPath(path: string): string | null {
  const match = /^members\[\s*value\s+eq\s+"([^"]+)"\s*\]$/i.exec(path.trim());
  return match ? match[1] : null;
}

export type ScimGroupState = {
  displayName: string;
  externalId: string | null;
  memberIds: string[];
};

/** Apply SCIM group PATCH operations to a copy of the current group state. */
export function applyGroupPatch(
  current: ScimGroupState,
  operations: ScimPatchOperation[],
): {
  state: ScimGroupState;
  changedFields: string[];
} {
  const state: ScimGroupState = {
    ...current,
    memberIds: [...current.memberIds],
  };
  const changed = new Set<string>();

  for (const expanded of operations.flatMap(expandOperation)) {
    const rawPath = expanded.path ?? "";
    const path = normalizePath(rawPath);
    if (!path)
      throw new ScimPatchError("PATCH operation needs a path or object value");

    if (path === "displayname") {
      if (expanded.op === "remove")
        throw new ScimPatchError("displayName cannot be removed");
      if (typeof expanded.value !== "string" || !expanded.value.trim())
        throw new ScimPatchError("displayName must be a non-empty string");
      const next = expanded.value.trim();
      if (next !== state.displayName) {
        state.displayName = next;
        changed.add("displayName");
      }
      continue;
    }
    if (path === "externalid") {
      if (expanded.op === "remove") {
        if (state.externalId !== null) {
          state.externalId = null;
          changed.add("externalId");
        }
        continue;
      }
      if (typeof expanded.value !== "string")
        throw new ScimPatchError("externalId must be a string");
      const next = expanded.value.trim() || null;
      if (next && next.length > 255)
        throw new ScimPatchError("externalId must be at most 255 characters");
      if (next !== state.externalId) {
        state.externalId = next;
        changed.add("externalId");
      }
      continue;
    }
    if (path === "members" || path.startsWith("members[")) {
      if (path.startsWith("members[")) {
        const filtered = parseMemberFilterPath(rawPath);
        if (!filtered)
          throw new ScimPatchError("Unsupported members filter path");
        if (expanded.op !== "remove")
          throw new ScimPatchError(
            "members[value eq ...] only supports remove",
          );
        state.memberIds = state.memberIds.filter((id) => id !== filtered);
        changed.add("memberIds");
        continue;
      }
      if (expanded.op === "remove") {
        const remove = new Set(extractMemberIds(expanded.value));
        state.memberIds = remove.size
          ? state.memberIds.filter((id) => !remove.has(id))
          : [];
        changed.add("memberIds");
        continue;
      }
      const ids = extractMemberIds(expanded.value);
      if (expanded.op === "add") {
        state.memberIds = [...new Set([...state.memberIds, ...ids])];
      } else {
        state.memberIds = [...new Set(ids)];
      }
      changed.add("memberIds");
      continue;
    }
    throw new ScimPatchError(`Unsupported PATCH path: ${expanded.path}`);
  }

  return { state, changedFields: [...changed] };
}

/** Parse a SCIM POST/PUT Group body. */
export function parseScimGroupInput(body: unknown): ScimGroupState {
  if (!isRecord(body))
    throw new ScimPatchError("Group body must be a JSON object");
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (!displayName) throw new ScimPatchError("displayName is required");
  if (displayName.length > 200)
    throw new ScimPatchError("displayName must be at most 200 characters");

  let externalId: string | null = null;
  if (body.externalId !== undefined && body.externalId !== null) {
    if (typeof body.externalId !== "string")
      throw new ScimPatchError("externalId must be a string");
    externalId = body.externalId.trim() || null;
    if (externalId && externalId.length > 255)
      throw new ScimPatchError("externalId must be at most 255 characters");
  }

  const memberIds = [...new Set(extractMemberIds(body.members))];
  return { displayName, externalId, memberIds };
}
