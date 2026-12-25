/**
 * pure approval helpers (no DB). The service layer owns persistence;
 * this module holds the status vocabulary and the expiry rule shared by the
 * list/decide paths and the unit tests.
 */
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "cancelled",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** A pending request whose deadline has passed is expired. */
export function isApprovalExpired(
  row: { status: string; expiresAt: Date | string | null | undefined },
  now: Date,
): boolean {
  if (
    row.status !== "pending" ||
    row.expiresAt === null ||
    row.expiresAt === undefined
  )
    return false;
  const t =
    row.expiresAt instanceof Date
      ? row.expiresAt.getTime()
      : new Date(row.expiresAt).getTime();
  return Number.isFinite(t) && t <= now.getTime();
}
