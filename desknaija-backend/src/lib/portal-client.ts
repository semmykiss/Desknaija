/** Browser-side helpers for remembering a visitor's recent portal tickets. */

export type RecentPortalTicket = {
  id: string;
  number: number;
  subject: string;
  token: string;
  at: string;
};

const MAX_RECENT = 6;

export function recentTicketsKey(tenantSlug: string): string {
  return `desknaija.portal.recent.${tenantSlug}`;
}

export function readRecentTickets(tenantSlug: string): RecentPortalTicket[] {
  try {
    const raw = window.localStorage.getItem(recentTicketsKey(tenantSlug));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentPortalTicket =>
          !!item &&
          typeof item === "object" &&
          typeof (item as RecentPortalTicket).id === "string" &&
          typeof (item as RecentPortalTicket).token === "string" &&
          typeof (item as RecentPortalTicket).number === "number" &&
          typeof (item as RecentPortalTicket).subject === "string",
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function storeRecentTicket(
  tenantSlug: string,
  ticket: Omit<RecentPortalTicket, "at">,
): void {
  try {
    const existing = readRecentTickets(tenantSlug).filter(
      (t) => t.id !== ticket.id,
    );
    const next: RecentPortalTicket[] = [
      { ...ticket, at: new Date().toISOString() },
      ...existing,
    ].slice(0, MAX_RECENT);
    window.localStorage.setItem(
      recentTicketsKey(tenantSlug),
      JSON.stringify(next),
    );
  } catch {
    // localStorage unavailable (private mode / quota) - recent tickets are best-effort.
  }
}

export function removeRecentTicket(
  tenantSlug: string,
  id: string,
): RecentPortalTicket[] {
  try {
    const next = readRecentTickets(tenantSlug).filter((t) => t.id !== id);
    window.localStorage.setItem(
      recentTicketsKey(tenantSlug),
      JSON.stringify(next),
    );
    return next;
  } catch {
    return [];
  }
}
