/**
 * Pure helpers shared by the customer support portal (server pages, public
 * APIs and client forms). No database or Node-only imports so this module can
 * be unit tested and bundled into client components.
 */

export const DEFAULT_PORTAL_ACCENT = "#4c1d95";
export const DEFAULT_PORTAL_WELCOME =
  "Submit a request, track its progress and reply to our team in one place.";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): boolean {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Validate and lower-case a portal accent colour (`#rrggbb`). */
export function normalizeAccentColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

/**
 * Logo URLs are rendered inside `<img src>`: only allow http(s) URLs and
 * same-origin absolute paths (never `javascript:`, `data:` or `//host`).
 */
export function isSafeLogoUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const url = value.trim();
  if (!url || url.length > 500 || /[\s\u0000-\u001f]/.test(url)) return false;
  if (url.startsWith("/")) return !url.startsWith("//");
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !!parsed.hostname
    );
  } catch {
    return false;
  }
}

/** Max serialized size for an uploaded raster logo stored as a data URL. */
export const MAX_LOGO_DATA_URL_LENGTH = 400_000;
const LOGO_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Uploaded logos are stored inline as resized raster data URLs. SVG is
 * deliberately excluded (it can carry active content) along with any
 * non-image data URL.
 */
export function isSafeLogoDataUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const url = value.trim();
  return (
    url.length > 22 &&
    url.length <= MAX_LOGO_DATA_URL_LENGTH &&
    LOGO_DATA_URL_RE.test(url)
  );
}

/** Logo source accepted from settings: remote/same-origin URL or uploaded raster data URL. */
export function isSafeBrandLogo(value: unknown): value is string {
  return isSafeLogoUrl(value) || isSafeLogoDataUrl(value);
}

export function slugifyPortal(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 100);
}

/**
 * Build a `/portal/...` link carrying the tenant slug as `?tenant=`, keeping
 * any existing query parameters and hash fragment.
 */
export function portalHref(path: string, tenantSlug?: string | null): string {
  if (!tenantSlug) return path;
  const [beforeHash, hash] = path.split("#", 2);
  const [base, query = ""] = beforeHash.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("tenant", tenantSlug);
  const qs = params.toString();
  return `${base}${qs ? `?${qs}` : ""}${hash !== undefined ? `#${hash}` : ""}`;
}

export function hexToHsl(
  hex: string,
): { h: number; s: number; l: number } | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const int = parseInt(match[1], 16);
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/**
 * CSS custom properties that re-theme the design system (primary/ring/glow)
 * for a branded portal subtree using the workspace accent colour.
 *
 * `--primary-deep` is a guaranteed-dark, slightly more saturated ramp of the
 * accent used for branded surfaces, so text remains readable against it.
 * readable even when a workspace picks a pale accent. `--brand-ink` is the
 * text colour for branded surfaces (dark ink on pale accents).
 */
export function portalAccentStyle(
  accent?: string | null,
): Record<string, string> {
  const hsl = hexToHsl(accent ?? "") ?? hexToHsl(DEFAULT_PORTAL_ACCENT)!;
  const foreground = hsl.l > 62 ? "222 47% 11%" : "0 0% 100%";
  const deepL = Math.max(10, Math.min(26, hsl.l - 8));
  const deepS = Math.max(24, Math.min(88, hsl.s));
  return {
    "--primary": `${hsl.h} ${hsl.s}% ${hsl.l}%`,
    "--primary-strong": `${hsl.h} ${hsl.s}% ${Math.max(8, hsl.l - 6)}%`,
    "--primary-deep": `${hsl.h} ${deepS}% ${deepL}%`,
    "--primary-foreground": foreground,
    "--brand-ink": foreground,
    "--ring": `${hsl.h} ${hsl.s}% ${Math.min(90, hsl.l + 4)}%`,
    "--primary-glow": `${hsl.h} ${hsl.s}% ${hsl.l}% / 0.12`,
  };
}

export type PortalBranding = {
  brandName: string;
  tagline: string;
  logoUrl: string | null;
  accentColor: string;
  supportEmail: string;
  welcome: string;
  initial: string;
};

export function buildPortalBranding(
  tenant: { name: string; slug: string },
  portal?: {
    welcome?: string;
    supportEmail?: string;
    brandName?: string;
    tagline?: string;
    logoUrl?: string;
    accentColor?: string | null;
  } | null,
): PortalBranding {
  const brandName =
    (portal?.brandName ?? "").trim() || tenant.name.trim() || "Support Portal";
  const welcome = (portal?.welcome ?? "").trim() || DEFAULT_PORTAL_WELCOME;
  const logo = (portal?.logoUrl ?? "").trim();
  return {
    brandName,
    tagline: (portal?.tagline ?? "").trim(),
    logoUrl: isSafeBrandLogo(logo) ? logo : null,
    accentColor:
      normalizeAccentColor(portal?.accentColor) ?? DEFAULT_PORTAL_ACCENT,
    supportEmail: (portal?.supportEmail ?? "").trim(),
    welcome,
    initial: (brandName.match(/[a-z0-9]/i)?.[0] ?? "D").toUpperCase(),
  };
}

/**
 * Which attachments a customer may see on their ticket:
 *  - files the customer uploaded themselves (uploaderId is null), and
 *  - files attached to a non-internal message that is part of the public thread.
 * Staff-only ticket-level uploads stay hidden.
 */
export function isAttachmentVisibleToCustomer(
  attachment: { uploaderId: string | null; messageId: string | null },
  visibleMessageIds: ReadonlySet<string>,
): boolean {
  if (attachment.messageId) return visibleMessageIds.has(attachment.messageId);
  return attachment.uploaderId === null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
