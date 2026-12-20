"use client";

import { useEffect } from "react";
import { storeRecentTicket } from "@/lib/portal-client";

/** Records the ticket the visitor is viewing so it appears under "Recent requests". */
export function RememberRecentTicket({
  tenantSlug,
  ticket,
}: {
  tenantSlug: string;
  ticket: { id: string; number: number; subject: string; token: string };
}) {
  useEffect(() => {
    storeRecentTicket(tenantSlug, ticket);
  }, [tenantSlug, ticket.id, ticket.number, ticket.subject, ticket.token]);
  return null;
}
