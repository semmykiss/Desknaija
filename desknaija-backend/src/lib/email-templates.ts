/**
 * Branded transactional email templates.
 *
 * Pure module (no DB / Node-only imports) so it can be unit tested and reused
 * by every delivery provider (Graph, SMTP, Resend and the stub outbox). The
 * HTML is table-based with inline styles for broad email-client support and
 * includes a mobile media query, a hidden preheader and a plain-text fallback.
 *
 * Security: every dynamic value is HTML-escaped; links and logo URLs are
 * validated (http/https/mailto only, relative paths resolved against the app
 * URL) before being placed in `href`/`src`.
 */
import { isSafeLogoUrl, normalizeAccentColor } from "@/lib/portal-shared";

export type EmailBrand = {
  /** Customer-facing brand name (portal brand name or workspace name). */
  brandName: string;
  /** Raw workspace name (shown when it differs from the brand name). */
  workspaceName: string;
  tagline?: string | null;
  /** Absolute, validated http(s) logo URL, or null for the monogram tile. */
  logoUrl?: string | null;
  /** #rrggbb accent colour (already validated). */
  accentColor: string;
  supportEmail?: string | null;
  /** Public app base URL used for relative links and the footer. */
  appUrl: string;
};

export type EmailDetail = { label: string; value: string };

export type EmailCallout = {
  title?: string;
  body: string;
  tone?: "info" | "success" | "warning";
};

export type EmailCta = { label: string; url: string };

export type BrandedEmailContent = {
  /** Small pill above the heading, e.g. "Invitation" or "Password reset". */
  eyebrow?: string;
  heading: string;
  /** Hidden inbox-preview line; derived from the first paragraph when absent. */
  preheader?: string;
  /** e.g. "Hi Ada,". */
  greeting?: string;
  paragraphs?: string[];
  /** Key/value panel (workspace, role, ticket number, ...). */
  details?: EmailDetail[];
  /** The customer's CSAT feedback, when provided. */
  csat?: TicketCsat;
  /** Quoted message block (staff reply, notification body, ...). */
  quote?: string;
  callout?: EmailCallout;
  cta?: EmailCta;
  footnote?: string;
  signOff?: string;
};

export type BrandedEmailInput = {
  brand: EmailBrand;
  content: BrandedEmailContent;
  subject: string;
  /** Override the copyright year (tests use a fixed value). */
  year?: number;
};

/** CSAT feedback for a ticket closure email. */
export type TicketCsat = {
  /** Rating from 1 (poor) to 5 (excellent). */
  rating: number;
  /** Optional written comment from the customer. */
  comment?: string | null;
};

/** Detailed key/value panel for ticket closure emails. */
export type TicketDetail = {
  label: string;
  value: string;
};

/** Content for a ticket-closed / ticket-resolved branded email. */
export type TicketClosureContent = {
  /** Small pill above the heading, e.g. "Resolved" or "Closed". */
  eyebrow?: string;
  heading: string;
  /** Hidden inbox-preview line; derived from the first paragraph when absent. */
  preheader?: string;
  /** e.g. "Hi Ada,". */
  greeting?: string;
  /** Key/value panel (ticket number, department, channel, ...). */
  details?: TicketDetail[];
  /** The customer's CSAT feedback, when provided. */
  csat?: TicketCsat;
  /** Quoted message block (staff reply, notification body, ...). */
  quote?: string;
  callout?: EmailCallout;
  cta?: EmailCta;
  footnote?: string;
  signOff?: string;
};

/** DeskNaija "Sovereign Navy" default accent used when a workspace has none. */
export const DEFAULT_EMAIL_ACCENT = "#22376f";

const FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'Noto Sans',sans-serif";
const INK = "#0f172a";
const BODY_TEXT = "#475569";
const MUTED = "#64748b";
const SUBTLE = "#7b8799";
const BORDER = "#e5eaf1";
const SURFACE = "#f8fafc";
const PAGE_BG = "#eef2f7";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function escapeEmailHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] as string,
  );
}

export function normalizeEmailAccent(value: unknown): string {
  return normalizeAccentColor(value) ?? DEFAULT_EMAIL_ACCENT;
}

function parseHex(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(channel: number): string {
  return Math.max(0, Math.min(255, Math.round(channel)))
    .toString(16)
    .padStart(2, "0");
}

/** Blend `hex` toward `target` by `weight` (0 = hex, 1 = target). */
export function mixHexColor(hex: string, target: string, weight: number): string {
  const [r1, g1, b1] = parseHex(hex);
  const [r2, g2, b2] = parseHex(target);
  const w = Math.max(0, Math.min(1, weight));
  return `#${toHex(r1 + (r2 - r1) * w)}${toHex(g1 + (g2 - g1) * w)}${toHex(
    b1 + (b2 - b1) * w,
  )}`;
}

/** Pick a readable text colour for a solid accent button. */
export function contrastTextFor(hex: string): string {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.56 ? "#101828" : "#ffffff";
}

/**
 * Validate a link for `href`: absolute http(s)/mailto URLs, or a same-origin
 * absolute path resolved against `appUrl`. Returns null when unsafe.
 */
export function safeEmailUrl(
  raw: string | null | undefined,
  appUrl?: string,
): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || /[\u0000-\u001f\u007f\s]/.test(value)) return null;
  if (/^mailto:/i.test(value)) {
    return /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(value) ? value : null;
  }
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }
  if (value.startsWith("/") && !value.startsWith("//") && appUrl) {
    try {
      const base = new URL(appUrl);
      if (base.protocol !== "http:" && base.protocol !== "https:") return null;
      const url = new URL(value, base.origin);
      return url.protocol === base.protocol || url.protocol === "https:"
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolve a workspace logo to an absolute http(s) URL when safe. */
export function safeEmailLogoUrl(
  raw: string | null | undefined,
  appUrl?: string,
): string | null {
  if (!isSafeLogoUrl(raw)) return null;
  const value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).toString();
    } catch {
      return null;
    }
  }
  const resolved = safeEmailUrl(value, appUrl);
  return resolved && /^https?:\/\//i.test(resolved) ? resolved : null;
}

/**
 * Build an email brand from workspace/portal settings. Relative logo paths
 * are resolved against the app URL and unsafe values are dropped.
 */
export function resolveEmailBrand(params: {
  workspaceName?: string | null;
  portal?: {
    brandName?: string | null;
    tagline?: string | null;
    logoUrl?: string | null;
    accentColor?: string | null;
    supportEmail?: string | null;
  } | null;
  appUrl: string;
}): EmailBrand {
  const workspaceName = params.workspaceName?.trim() || "DeskNaija";
  const brandName = params.portal?.brandName?.trim() || workspaceName;
  const supportRaw = params.portal?.supportEmail?.trim().toLowerCase() ?? "";
  const supportEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportRaw)
    ? supportRaw
    : null;
  return {
    brandName,
    workspaceName,
    tagline: params.portal?.tagline?.trim() || null,
    logoUrl: safeEmailLogoUrl(params.portal?.logoUrl, params.appUrl),
    accentColor: normalizeEmailAccent(params.portal?.accentColor),
    supportEmail,
    appUrl: params.appUrl,
  };
}

/** Truncate text for the hidden inbox preview / plain-text clipping. */
export function emailPreheader(
  content: BrandedEmailContent,
  maxLength = 140,
): string {
  const source = (
    content.preheader ??
    content.paragraphs?.find((p) => p.trim()) ??
    content.callout?.body ??
    content.heading ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
  if (source.length <= maxLength) return source;
  return `${source.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function htmlLines(text: string): string {
  return escapeEmailHtml(text).replace(/\r?\n/g, "<br/>");
}

/** Plain-text version derived from structured content. */
export function renderBrandedEmailText(
  brand: EmailBrand,
  content: BrandedEmailContent,
  year: number = new Date().getFullYear(),
): string {
  const lines: string[] = [];
  if (content.eyebrow) lines.push(content.eyebrow.toUpperCase());
  if (content.details?.length) {
    lines.push("");
    for (const detail of content.details) {
      lines.push(`${detail.label}: ${detail.value}`);
    }
  }
  lines.push(content.heading);
  if (content.greeting) {
    lines.push("", content.greeting);
  }
  for (const paragraph of content.paragraphs ?? []) {
    if (paragraph.trim()) lines.push("", paragraph);
  }
  if (content.quote?.trim()) {
    lines.push("", ...content.quote.split(/\r?\n/));
  }
  if (content.callout) {
    const title = content.callout.title ? `${content.callout.title}: ` : "";
    lines.push("", `${title}${content.callout.body}`);
  }
  if (content.csat) {
    lines.push("");
    lines.push(`Rating: ${"★".repeat(content.csat.rating)}${"☆".repeat(5 - content.csat.rating)}`);
    if (content.csat.comment?.trim()) {
      lines.push(`Comment: ${content.csat.comment}`);
    }
  }
  if (content.cta) {
    const url = safeEmailUrl(content.cta.url, brand.appUrl);
    if (url) lines.push("", `${content.cta.label}:`, url);
  }
  if (content.signOff) lines.push("", content.signOff);
  if (content.footnote) lines.push("", content.footnote);

  lines.push("", "---");
  lines.push(
    `${brand.brandName}${
      brand.workspaceName && brand.workspaceName !== brand.brandName
        ? ` · ${brand.workspaceName}`
        : ""
    }`,
  );
  if (brand.supportEmail) lines.push(`Questions? ${brand.supportEmail}`);
  lines.push(`© ${year} ${brand.brandName} · Powered by DeskNaija`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// HTML renderer
// ---------------------------------------------------------------------------

function renderDetails(details: TicketDetail[], accent: string): string {
  const rows = details
    .filter((d) => d.label.trim())
    .map((detail, index) => {
      const divider =
        index === 0
          ? ""
          : `<tr><td colspan="1" style="border-top:1px solid ${BORDER};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr>`;
      return `${divider}<tr>
        <td class="email-detail-label" style="padding:11px 0 3px;font-family:${FONT_STACK};font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;color:${MUTED};">${escapeEmailHtml(detail.label)}</td>
        <td style="padding:0 0 11px;font-family:${FONT_STACK};font-size:14px;line-height:21px;font-weight:600;color:${INK};word-break:break-word;">${htmlLines(detail.value)}</td>
      </tr>`;
    })
    .join("");
  if (!rows) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0;background-color:${SURFACE};border:1px solid #e8eef5;border-radius:14px;border-collapse:separate;">
    <tr>
      <td style="padding:4px 18px 6px;border-left:3px solid ${accent};border-radius:14px 0 0 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
      </td>
    </tr>
  </table>`;
}

function renderCallout(callout: EmailCallout, accent: string): string {
  const tone = callout.tone ?? "info";
  const palette =
    tone === "success"
      ? { bg: "#ecfdf3", border: "#a7e3c0", ink: "#166534", title: "#14532d" }
      : tone === "warning"
        ? { bg: "#fff7e6", border: "#f3d18b", ink: "#7c4a03", title: "#5c3602" }
        : {
            bg: mixHexColor(accent, "#ffffff", 0.92),
            border: mixHexColor(accent, "#ffffff", 0.72),
            ink: mixHexColor(accent, "#000000", 0.25),
            title: mixHexColor(accent, "#000000", 0.4),
          };
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 0;background-color:${palette.bg};border:1px solid ${palette.border};border-radius:12px;border-collapse:separate;">
    <tr>
      <td style="padding:13px 16px;font-family:${FONT_STACK};font-size:13px;line-height:20px;color:${palette.ink};">
        ${
          callout.title
            ? `<div style="font-weight:700;color:${palette.title};margin:0 0 2px;">${escapeEmailHtml(callout.title)}</div>`
            : ""
        }
        <div>${htmlLines(callout.body)}</div>
      </td>
    </tr>
  </table>`;
}

function renderButton(
  cta: EmailCta,
  accent: string,
  appUrl: string,
): string {
  const href = safeEmailUrl(cta.url, appUrl);
  if (!href) return "";
  const ink = contrastTextFor(accent);
  const accentDark = mixHexColor(accent, "#000000", 0.16);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
    <tr>
      <td align="center" bgcolor="${accent}" style="border-radius:10px;background-color:${accent};background-image:linear-gradient(180deg, ${accent} 0%, ${accentDark} 100%);box-shadow:0 1px 2px rgba(15,23,42,0.12);">
        <a class="email-btn" href="${escapeEmailHtml(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 30px;font-family:${FONT_STACK};font-size:15px;line-height:20px;font-weight:700;color:${ink};text-decoration:none;border-radius:10px;letter-spacing:0.01em;">${escapeEmailHtml(cta.label)}</a>
      </td>
    </tr>
  </table>
  <p style="margin:14px 0 0;font-family:${FONT_STACK};font-size:12px;line-height:18px;color:${MUTED};word-break:break-word;">Button not working? Copy and paste this link into your browser:<br/><a href="${escapeEmailHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:${accentDark};text-decoration:underline;word-break:break-all;">${escapeEmailHtml(href)}</a></p>`;
}

/** Render the full responsive HTML email. */
export function renderBrandedEmail(input: BrandedEmailInput): {
  html: string;
  text: string;
  preheader: string;
} {
  const { brand, content, subject } = input;
  const year = input.year ?? new Date().getFullYear();
  const accent = normalizeEmailAccent(brand.accentColor);
  const accentLight = mixHexColor(accent, "#ffffff", 0.36);
  const accentDark = mixHexColor(accent, "#000000", 0.16);
  const accentTint = mixHexColor(accent, "#ffffff", 0.92);
  const accentBorder = mixHexColor(accent, "#ffffff", 0.74);
  const preheader = emailPreheader(content);
  const safeAppUrl = safeEmailUrl(brand.appUrl, brand.appUrl) ?? "#";
  const logoUrl = safeEmailLogoUrl(brand.logoUrl, brand.appUrl);
  const supportHref = brand.supportEmail
    ? safeEmailUrl(`mailto:${brand.supportEmail}`, brand.appUrl)
    : null;

  const initial = (brand.brandName.trim()[0] ?? "D").toUpperCase();
  const monogram = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
    <tr>
      <td width="42" height="42" align="center" valign="middle" bgcolor="${accent}" style="width:42px;height:42px;border-radius:11px;background-color:${accent};background-image:linear-gradient(135deg, ${accent} 0%, ${accentLight} 100%);font-family:${FONT_STACK};font-size:19px;line-height:42px;font-weight:800;color:${contrastTextFor(accent)};text-align:center;">${escapeEmailHtml(initial)}</td>
    </tr>
  </table>`;
  const brandMark = logoUrl
    ? `<img src="${escapeEmailHtml(logoUrl)}" alt="${escapeEmailHtml(brand.brandName)}" height="40" style="display:block;height:40px;max-width:190px;width:auto;border:0;outline:none;text-decoration:none;" />`
    : monogram;

  const subline =
    brand.brandName !== brand.workspaceName
      ? brand.workspaceName
      : brand.tagline || null;

  const eyebrow = content.eyebrow
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;">
        <tr>
          <td bgcolor="${accentTint}" style="border-radius:999px;background-color:${accentTint};padding:5px 12px;font-family:${FONT_STACK};font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:${mixHexColor(accent, "#000000", 0.18)};">${escapeEmailHtml(content.eyebrow)}</td>
        </tr>
      </table>`
    : "";

  const greeting = content.greeting
    ? `<p style="margin:18px 0 0;font-family:${FONT_STACK};font-size:15px;line-height:24px;color:#1e293b;">${htmlLines(content.greeting)}</p>`
    : "";
  const paragraphs = (content.paragraphs ?? [])
    .filter((p) => p.trim())
    .map(
      (p) =>
        `<p style="margin:12px 0 0;font-family:${FONT_STACK};font-size:15px;line-height:25px;color:${BODY_TEXT};">${htmlLines(p)}</p>`,
    )
    .join("");
  const quote = content.quote?.trim()
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 0;background-color:${SURFACE};border:1px solid #e8eef5;border-radius:14px;border-collapse:separate;">
        <tr>
          <td style="padding:16px 18px;border-left:3px solid ${accent};border-radius:14px 0 0 14px;font-family:${FONT_STACK};font-size:15px;line-height:25px;color:#1e293b;word-break:break-word;">${htmlLines(content.quote)}</td>
        </tr>
      </table>`
    : "";
  const details = content.details?.length
    ? renderDetails(content.details, accent)
    : "";
  const callout = content.callout
    ? renderCallout(content.callout, accent)
    : "";
  const button = content.cta
    ? renderButton(content.cta, accent, brand.appUrl)
    : "";
  const signOff = content.signOff
    ? `<p style="margin:22px 0 0;font-family:${FONT_STACK};font-size:14px;line-height:22px;color:${BODY_TEXT};">${htmlLines(content.signOff)}</p>`
    : "";
  const footnote = content.footnote
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;">
        <tr><td style="border-top:1px solid #edf1f6;font-size:0;line-height:0;height:1px;">&nbsp;</td></tr>
        <tr><td style="padding:16px 0 0;font-family:${FONT_STACK};font-size:13px;line-height:20px;color:${MUTED};">${htmlLines(content.footnote)}</td></tr>
      </table>`
    : "";

  // Ticket CSAT section (HTML)
  const csatHtml = content.csat
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 0;background-color:#071426;border-radius:12px;border-collapse:separate;">
        <tr>
          <td style="padding:16px 20px;font-family:${FONT_STACK};font-size:15px;line-height:25px;color:#f8fafc;">
            <div style="font-weight:700;color:#C9A24A;margin-bottom:8px;">How did we do?</div>
            <div style="font-size:48px;line-height:1;display:inline-block;margin-right:16px;">${"★".repeat(content.csat.rating)}${"☆".repeat(5 - content.csat.rating)}</div>
            <div>${escapeEmailHtml(content.csat.comment || "")}</div>
          </td>
        </tr>
      </table>`
    : "";

  const brandLine = `${escapeEmailHtml(brand.brandName)}${
    brand.workspaceName && brand.workspaceName !== brand.brandName
      ? ` · ${escapeEmailHtml(brand.workspaceName)}`
      : ""
  }`;

  const html = `<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeEmailHtml(subject)}</title>
  <!--[if mso]>
  <noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
  <![endif]-->
  <style>
    html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; }
    * { -ms-text-size-adjust: 100%; -webkit-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; }
    a { text-decoration: none; }
    @media only screen and (max-width: 620px) {
      .email-outer { padding: 20px 10px !important; }
      .email-shell { width: 100% !important; border-radius: 16px !important; }
      .email-px { padding-left: 22px !important; padding-right: 22px !important; }
      .email-h1 { font-size: 22px !important; line-height: 29px !important; }
      .email-btn { display: block !important; text-align: center !important; padding-left: 18px !important; padding-right: 18px !important; }
      .email-cta-cell { width: 100% !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;width:100%;background-color:${PAGE_BG};">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-family:${FONT_STACK};color:${PAGE_BG};">${escapeEmailHtml(preheader)}&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;&#847;</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE_BG}" style="background-color:${PAGE_BG};">
    <tr>
      <td class="email-outer" align="center" style="padding:40px 16px;">
        <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
        <table role="presentation" class="email-shell" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:600px;max-width:600px;background-color:#ffffff;border:1px solid ${BORDER};border-radius:18px;border-collapse:separate;overflow:hidden;">
          <tr>
            <td style="height:6px;font-size:0;line-height:0;background-color:${accent};background-image:linear-gradient(90deg, ${accent} 0%, ${accentLight} 100%);">&nbsp;</td>
          </tr>
          <tr>
            <td class="email-px" style="padding:26px 36px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="42" valign="middle" style="width:42px;">${brandMark}</td>
                  <td valign="middle" style="padding-left:12px;font-family:${FONT_STACK};">
                    <div style="font-size:16px;line-height:21px;font-weight:800;letter-spacing:-0.01em;color:${INK};">${escapeEmailHtml(brand.brandName)}</div>
                    ${subline ? `<div style="margin-top:1px;font-size:12px;line-height:16px;font-weight:500;color:${MUTED};">${escapeEmailHtml(subline)}</div>` : ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-px" style="padding:26px 36px 34px;">
              ${eyebrow}
              ${details}
              <h1 class="email-h1" style="margin:0;font-family:${FONT_STACK};font-size:26px;line-height:33px;font-weight:800;letter-spacing:-0.025em;color:${INK};">${escapeEmailHtml(content.heading)}</h1>
              ${greeting}
              ${paragraphs}
              ${quote}
              ${callout}
              ${csatHtml}
              ${button}
              ${signOff}
              ${footnote}
            </td>
          </tr>
          <tr>
            <td class="email-px" bgcolor="${SURFACE}" style="padding:18px 36px;background-color:${SURFACE};border-top:1px solid #edf1f6;font-family:${FONT_STACK};font-size:12px;line-height:19px;color:${SUBTLE};">
              <div style="font-weight:600;color:${MUTED};">${brandLine}</div>
              <div style="margin-top:2px;">
                ${
                  brand.supportEmail && supportHref
                    ? `Questions? <a href="${escapeEmailHtml(supportHref)}" style="color:${accentDark};text-decoration:underline;">${escapeEmailHtml(brand.supportEmail)}</a>`
                    : "Automated message from your support workspace."
                }
              </div>
              <div style="margin-top:8px;">© ${year} ${escapeEmailHtml(brand.brandName)} · Powered by <a href="${escapeEmailHtml(safeAppUrl)}" target="_blank" rel="noopener noreferrer" style="color:${accentDark};font-weight:600;text-decoration:none;">DeskNaija</a></div>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
        <div style="max-width:600px;margin:14px auto 0;font-family:${FONT_STACK};font-size:11px;line-height:17px;color:${SUBTLE};text-align:center;">
          ${escapeEmailHtml(brand.brandName)} uses DeskNaija to manage customer conversations securely.
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    html,
    text: renderBrandedEmailText(brand, content, year),
    preheader,
  };
}
