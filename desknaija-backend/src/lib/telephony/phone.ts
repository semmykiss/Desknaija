/**
 * Phone number helpers with Nigeria-first normalization.
 *
 * Operators and customers usually type local Nigerian numbers such as
 * `0801 234 5678` or `2348012345678`; telephony providers expect E.164
 * (`+2348012345678`). Pure and dependency-free so it can be shared with tests.
 */
export const E164_RE = /^\+[1-9]\d{6,14}$/;

/** Countries with a trunk dialling code we can safely expand local numbers for. */
export const DEFAULT_DIAL_CODES: Record<string, string> = {
  NG: "234",
  GH: "233",
  KE: "254",
  ZA: "27",
  GB: "44",
  US: "1",
};

/**
 * Normalize a user-entered phone number to E.164. Returns null when the input
 * is not a plausible number. Handles:
 *  - `08012345678` -> `+2348012345678` (default country NG)
 *  - `2348012345678` -> `+2348012345678`
 *  - `002348012345678` -> `+2348012345678`
 *  - `+234 801 234 5678` -> `+2348012345678`
 */
export function normalizeE164(
  input: string | null | undefined,
  defaultCountry: string = "NG",
): string | null {
  if (!input) return null;
  let value = String(input).trim().replace(/[\s().-]/g, "");
  if (!value) return null;
  if (value.startsWith("00")) value = `+${value.slice(2)}`;

  const dialCode = DEFAULT_DIAL_CODES[defaultCountry.toUpperCase()];
  if (!value.startsWith("+")) {
    if (value.startsWith("0") && dialCode) {
      value = `+${dialCode}${value.slice(1)}`;
    } else if (dialCode && value.startsWith(dialCode)) {
      value = `+${value}`;
    } else if (!dialCode) {
      return null;
    } else {
      value = `+${value}`;
    }
  }

  return E164_RE.test(value) ? value : null;
}

/** True when the number is a Nigerian E.164 number (+234...). */
export function isNigerianNumber(e164: string | null | undefined): boolean {
  return Boolean(e164 && /^\+234[789]\d{9}$/.test(e164));
}

/** Display-friendly Nigerian format: +234 801 234 5678. */
export function formatPhoneDisplay(e164: string | null | undefined): string {
  if (!e164) return "-";
  if (/^\+234\d{10}$/.test(e164)) {
    return `${e164.slice(0, 4)} ${e164.slice(4, 7)} ${e164.slice(7, 10)} ${e164.slice(10)}`;
  }
  return e164;
}
