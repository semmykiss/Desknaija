/**
 * Pure helpers for the self-service user profile (no server-only imports so
 * the same validators are shared by the API route, tests and the client UI).
 */

export const PROFILE_AVAILABILITY = [
  "online",
  "away",
  "busy",
  "in_meeting",
  "focus",
] as const;

export type ProfileAvailability = (typeof PROFILE_AVAILABILITY)[number];

export const PROFILE_AVAILABILITY_LABELS: Record<ProfileAvailability, string> = {
  online: "Available",
  away: "Away",
  busy: "Busy",
  in_meeting: "In a meeting",
  focus: "Focus time",
};

export const PROFILE_LOCALES = [
  { value: "en", label: "English" },
  { value: "en-NG", label: "English (Nigeria)" },
  { value: "fr", label: "Français" },
  { value: "pt", label: "Português" },
  { value: "es", label: "Español" },
  { value: "ar", label: "العربية" },
  { value: "ha", label: "Hausa" },
  { value: "ig", label: "Igbo" },
  { value: "yo", label: "Yorùbá" },
  { value: "pcm", label: "Nigerian Pidgin" },
  { value: "sw", label: "Kiswahili" },
  { value: "de", label: "Deutsch" },
  { value: "zh", label: "中文" },
] as const;

export const PROFILE_LOCALE_VALUES = PROFILE_LOCALES.map((l) => l.value);

export const PROFILE_COLOR_PRESETS = [
  "#22376f",
  "#0a1730",
  "#0f766e",
  "#1d4ed8",
  "#6d28d9",
  "#be185d",
  "#b45309",
  "#15803d",
  "#b91c1c",
  "#334155",
] as const;

export const DEFAULT_PROFILE_ACCENT = "#22376f";
export const PROFILE_TEXT_MAX = {
  displayName: 120,
  title: 150,
  pronouns: 40,
  bio: 600,
  phone: 40,
  location: 120,
  timezone: 80,
  signature: 1000,
} as const;

/** Max serialised length for an uploaded avatar data URL (~300 KB image). */
export const AVATAR_DATA_URL_MAX = 400_000;
export const AVATAR_REMOTE_URL_MAX = 2048;

const AVATAR_DATA_URL_RE =
  /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+={0,2}$/i;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const PHONE_RE = /^[0-9+()\-.\s]{5,40}$/;

/**
 * Accepts either a small raster image data URL (produced by the client-side
 * avatar cropper) or an http(s) image URL. Everything else - javascript:,
 * data:image/svg+xml, malformed URLs, oversized payloads - is rejected.
 */
export function isSafeAvatarUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (v.length > AVATAR_DATA_URL_MAX) return false;
  if (/^data:/i.test(v)) return AVATAR_DATA_URL_RE.test(v);
  if (v.length > AVATAR_REMOTE_URL_MAX) return false;
  try {
    const url = new URL(v);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function normalizeProfileColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  return HEX_COLOR_RE.test(v) ? v.toLowerCase() : null;
}

export function isValidProfileColor(value: unknown): boolean {
  return (
    typeof value === "string" && HEX_COLOR_RE.test(value.trim())
  );
}

export function isValidTimezone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v || v.length > PROFILE_TEXT_MAX.timezone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v }).format();
    return true;
  } catch {
    return false;
  }
}

export function isValidPhone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v) return true;
  return PHONE_RE.test(v);
}

/** Relative luminance check → readable text colour on an accent tile. */
export function contrastTextOn(hex: string | null | undefined): string {
  const v = normalizeProfileColor(hex);
  if (!v) return "#ffffff";
  const lum = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = lum(parseInt(v.slice(1, 3), 16));
  const g = lum(parseInt(v.slice(3, 5), 16));
  const b = lum(parseInt(v.slice(5, 7), 16));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.55 ? "#0a1730" : "#ffffff";
}

/** Two-letter initials for avatar fallbacks. */
export function profileInitials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Preferred display name, falling back to the legal/full name. */
export function displayNameOf(
  name: string | null | undefined,
  displayName?: string | null,
): string {
  const preferred = (displayName ?? "").trim();
  if (preferred) return preferred;
  return (name ?? "").trim() || "User";
}

/** Accent used for avatar/banner when the user hasn't picked one. */
export function profileAccent(hex: string | null | undefined): string {
  return normalizeProfileColor(hex) ?? DEFAULT_PROFILE_ACCENT;
}

/** Convert an empty form value into null for nullable profile fields. */
export function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const v = value.trim();
  return v ? v : null;
}
