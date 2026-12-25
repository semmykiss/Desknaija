/**
 * Best-effort public client IP from proxy headers (public endpoints only).
 * Never trust this for security decisions — it is displayed as visitor context.
 */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && /^[0-9a-fA-F.:]+$/.test(first)) return first;
  }
  const real = headers.get("x-real-ip")?.trim();
  if (real && /^[0-9a-fA-F.:]+$/.test(real)) return real;
  return null;
}
