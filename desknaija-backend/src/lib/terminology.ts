/**
 * Workspace terminology: industry-friendly names for the core objects in the
 * product. Stored in `tenants.settings.customization.terminology` so different
 * verticals (healthcare, real estate, government, ...) can use their own
 * language without code changes.
 */

export type Terminology = {
  ticketSingular: string;
  ticketPlural: string;
  customerSingular: string;
  customerPlural: string;
  agentSingular: string;
  agentPlural: string;
  departmentSingular: string;
  departmentPlural: string;
  kbLabel: string;
  chatLabel: string;
};

export const DEFAULT_TERMINOLOGY: Terminology = {
  ticketSingular: "Ticket",
  ticketPlural: "Tickets",
  customerSingular: "Customer",
  customerPlural: "Customers",
  agentSingular: "Agent",
  agentPlural: "Agents",
  departmentSingular: "Department",
  departmentPlural: "Departments",
  kbLabel: "Knowledge Base",
  chatLabel: "Live Chat",
};

export const TERMINOLOGY_FIELDS: Array<{
  key: keyof Terminology;
  label: string;
  hint: string;
  max: number;
}> = [
  {
    key: "ticketSingular",
    label: "Ticket (singular)",
    hint: "e.g. Request, Case, Patient request",
    max: 40,
  },
  {
    key: "ticketPlural",
    label: "Ticket (plural)",
    hint: "e.g. Requests, Cases, Patient requests",
    max: 40,
  },
  {
    key: "customerSingular",
    label: "Contact (singular)",
    hint: "e.g. Customer, Patient, Resident, Citizen",
    max: 40,
  },
  {
    key: "customerPlural",
    label: "Contact (plural)",
    hint: "e.g. Customers, Patients, Residents, Citizens",
    max: 40,
  },
  {
    key: "agentSingular",
    label: "Agent (singular)",
    hint: "e.g. Agent, Care coordinator, Officer",
    max: 40,
  },
  {
    key: "agentPlural",
    label: "Agent (plural)",
    hint: "e.g. Agents, Coordinators, Officers",
    max: 40,
  },
  {
    key: "departmentSingular",
    label: "Department (singular)",
    hint: "e.g. Department, Team, Practice",
    max: 40,
  },
  {
    key: "departmentPlural",
    label: "Department (plural)",
    hint: "e.g. Departments, Teams, Practices",
    max: 40,
  },
  {
    key: "kbLabel",
    label: "Knowledge base label",
    hint: "e.g. Knowledge Base, Help Centre, Policy Library",
    max: 60,
  },
  {
    key: "chatLabel",
    label: "Live chat label",
    hint: "e.g. Live Chat, Concierge, Web Messenger",
    max: 60,
  },
];

const MAX = 60;

function clean(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const v = value.trim().replace(/\s+/g, " ").slice(0, MAX);
  return v || fallback;
}

/** Merge a stored/partial terminology object over the defaults, sanitising each label. */
export function normalizeTerminology(raw: unknown): Terminology {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const out = { ...DEFAULT_TERMINOLOGY };
  for (const key of Object.keys(DEFAULT_TERMINOLOGY) as Array<
    keyof Terminology
  >) {
    out[key] = clean(input[key], DEFAULT_TERMINOLOGY[key]);
  }
  return out;
}

/** Read terminology out of a tenant's raw `settings` JSON. */
export function getTerminology(tenantSettings: unknown): Terminology {
  const customization = (
    tenantSettings as
      { customization?: { terminology?: unknown } } | null | undefined
  )?.customization;
  return normalizeTerminology(customization?.terminology);
}

/** Read the selected industry key out of a tenant's raw `settings` JSON. */
export function getIndustryKey(tenantSettings: unknown): string | null {
  const customization = (
    tenantSettings as
      { customization?: { industry?: unknown } } | null | undefined
  )?.customization;
  return typeof customization?.industry === "string" && customization.industry
    ? customization.industry
    : null;
}
