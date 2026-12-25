/**
 * SCIM 2.0 protocol constants and response helpers (pure).
 */
export const SCIM_CONTENT_TYPE = "application/scim+json; charset=utf-8";

export const SCIM_SCHEMAS = {
  user: "urn:ietf:params:scim:schemas:core:2.0:User",
  group: "urn:ietf:params:scim:schemas:core:2.0:Group",
  listResponse: "urn:ietf:params:scim:api:messages:2.0:ListResponse",
  patchOp: "urn:ietf:params:scim:api:messages:2.0:PatchOp",
  error: "urn:ietf:params:scim:api:messages:2.0:Error",
  serviceProviderConfig:
    "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig",
  resourceType: "urn:ietf:params:scim:schemas:core:2.0:ResourceType",
  schema: "urn:ietf:params:scim:schemas:core:2.0:Schema",
} as const;

export const SCIM_MAX_PAGE_SIZE = 200;
export const SCIM_DEFAULT_PAGE_SIZE = 100;

export type ScimErrorBody = {
  schemas: [typeof SCIM_SCHEMAS.error];
  status: string;
  detail: string;
  scimType?: string;
};

export function scimErrorBody(
  status: number,
  detail: string,
  scimType?: string,
): ScimErrorBody {
  const body: ScimErrorBody = {
    schemas: [SCIM_SCHEMAS.error],
    status: String(status),
    detail,
  };
  if (scimType) body.scimType = scimType;
  return body;
}

export type ScimListResponse<T> = {
  schemas: [typeof SCIM_SCHEMAS.listResponse];
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
  Resources: T[];
};

export function scimListResponse<T>(
  resources: T[],
  totalResults: number,
  startIndex: number,
): ScimListResponse<T> {
  return {
    schemas: [SCIM_SCHEMAS.listResponse],
    totalResults,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  };
}

export type ScimPagination = { startIndex: number; count: number };

/** Parse SCIM `startIndex` (1-based) and `count` (0..SCIM_MAX_PAGE_SIZE). */
export function parseScimPagination(
  params: URLSearchParams,
): ScimPagination | null {
  const rawStart = params.get("startIndex");
  const rawCount = params.get("count");
  let startIndex = 1;
  let count = SCIM_DEFAULT_PAGE_SIZE;
  if (rawStart !== null && rawStart !== "") {
    if (!/^\d+$/.test(rawStart)) return null;
    startIndex = Number(rawStart);
    if (!Number.isSafeInteger(startIndex) || startIndex < 1) return null;
  }
  if (rawCount !== null && rawCount !== "") {
    if (!/^\d+$/.test(rawCount)) return null;
    count = Number(rawCount);
    if (!Number.isSafeInteger(count) || count < 0) return null;
    count = Math.min(count, SCIM_MAX_PAGE_SIZE);
  }
  return { startIndex, count };
}

export function parseScimSort(
  params: URLSearchParams,
  allowed: string[],
): { sortBy: string | null; sortOrder: "ascending" | "descending" } | null {
  const rawSortBy = params.get("sortBy");
  const rawSortOrder = params.get("sortOrder");
  let sortBy: string | null = null;
  if (rawSortBy !== null && rawSortBy !== "") {
    const match = allowed.find(
      (a) => a.toLowerCase() === rawSortBy.toLowerCase(),
    );
    if (!match) return null;
    sortBy = match;
  }
  let sortOrder: "ascending" | "descending" = "ascending";
  if (rawSortOrder !== null && rawSortOrder !== "") {
    const lower = rawSortOrder.toLowerCase();
    if (lower !== "ascending" && lower !== "descending") return null;
    sortOrder = lower;
  }
  return { sortBy, sortOrder };
}

/** Build a SCIM resource `meta` block. */
export function scimMeta(input: {
  resourceType: string;
  id: string;
  created?: Date | string | null;
  lastModified?: Date | string | null;
  location: string;
}) {
  const iso = (v: Date | string | null | undefined) =>
    v ? new Date(v).toISOString() : undefined;
  return {
    resourceType: input.resourceType,
    created: iso(input.created),
    lastModified: iso(input.lastModified),
    location: input.location,
  };
}

/** True for a non-empty string that looks like an email address (light SCIM validation). */
export function isScimEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) &&
    value.trim().length <= 320
  );
}
