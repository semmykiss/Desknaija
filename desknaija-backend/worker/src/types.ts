export type Principal = {
  userId: string;
  tenantId: string;
  name: string;
  email: string;
  legacyRole: string;
  roleKeys: string[];
  isAdmin: boolean;
  isSupervisor: boolean;
};

export type TicketRef = {
  id: string;
  tenantId: string;
  assigneeId: string | null;
  status: string;
};

export interface PrincipalStore {
  resolvePrincipal(
    userId: string,
    tenantId: string,
  ): Promise<Principal | null>;
  findTicket(tenantId: string, ticketId: string): Promise<TicketRef | null>;
}
