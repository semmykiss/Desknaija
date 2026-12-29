/**
 * Presentation helpers shared by the Executive Report page and the
 * PDF / Excel / PowerPoint exporters. Kept dependency-free so it can be
 * imported from both the backend and the frontend Server Component.
 */

export type ExecKpiFormat =
  | "int"
  | "pct"
  | "minutes"
  | "score"
  | "currency"
  | "text";

export function formatExecKpiValue(value: number, format: ExecKpiFormat): string {
  const n = Number.isFinite(value) ? value : 0;
  switch (format) {
    case "pct":
      return `${Math.round(n)}%`;
    case "minutes":
      return formatExecMinutes(n);
    case "score":
      return `${(Math.round(n * 10) / 10).toFixed(1)} / 5`;
    case "currency":
      return `NGN ${new Intl.NumberFormat("en-NG").format(Math.round(n))}`;
    case "text":
      return typeof value === "string" ? value : String(value ?? "");
    case "int":
    default:
      return new Intl.NumberFormat("en-NG").format(Math.round(n));
  }
}

/** Human friendly duration from a number of minutes (e.g. "2h 15m"). */
export function formatExecMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes || 0));
  if (total < 60) return `${total}m`;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours < 24) return mins ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

export function formatExecGrowth(growth: number | null | undefined): string {
  if (growth === null || growth === undefined || !Number.isFinite(growth)) return "—";
  const rounded = Math.round(growth);
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

export function formatExecDate(
  value: string | null | undefined,
  withTime = false,
): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "UTC",
  });
}

export function formatExecDateTime(value: string | null | undefined): string {
  return formatExecDate(value, true);
}

/** Convert an arbitrary string to PDF/Helvetica-safe text. */
export function asciiSafe(value: string): string {
  return String(value ?? "")
    .replace(/\u20a6/g, "NGN ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/[^\x20-\x7E\n]/g, "");
}
