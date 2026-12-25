/**
 * Skill-based routing hints for chat to ticket conversion.
 *
 * Infers a department hint from keywords in the chat transcript. It is a
 * *hint* only - the conversion service uses it to pre-select a department
 * when the chat has none, and the agent can always override it. No auto
 * assignment to an individual agent is performed.
 */

export type RoutingRule = {
  departmentId: string;
  departmentName?: string;
  keywords: string[];
};

/** Choose the first rule whose keywords match the transcript (case-insensitive). */
export function inferDepartmentHint(
  transcript: string,
  rules: RoutingRule[],
): RoutingRule | null {
  const lower = transcript.toLowerCase();
  return (
    rules.find((rule) =>
      rule.keywords.some(
        (kw) => kw.length > 0 && lower.includes(kw.toLowerCase()),
      ),
    ) ?? null
  );
}

/** Default routing rules (generic; tenants can override via settings in future). */
export const DEFAULT_ROUTING_RULES: RoutingRule[] = [
  {
    departmentId: "billing",
    departmentName: "Billing",
    keywords: ["refund", "invoice", "payment", "charge", "billing", "card"],
  },
  {
    departmentId: "technical",
    departmentName: "Technical Support",
    keywords: ["error", "crash", "bug", "login", "upload", "app", "website"],
  },
  {
    departmentId: "sales",
    departmentName: "Sales",
    keywords: ["price", "quote", "plan", "upgrade", "trial", "purchase"],
  },
];
