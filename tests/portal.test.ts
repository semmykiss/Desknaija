/**
 * Customer support portal - pure unit tests (no DB, no network).
 *
 * Covers branding/normalisation helpers, tenant-aware link building, customer
 * attachment visibility, the fixed-window rate limiter and portal settings
 * defaults. Live-server behaviour is covered by `portal-http.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PORTAL_ACCENT,
  DEFAULT_PORTAL_WELCOME,
  buildPortalBranding,
  formatFileSize,
  hexToHsl,
  isAttachmentVisibleToCustomer,
  isSafeLogoUrl,
  isUuid,
  normalizeAccentColor,
  portalAccentStyle,
  portalHref,
} from "@/lib/portal-shared";
import { clientAddressFromHeaders, createFixedWindowLimiter } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";

describe("portal branding helpers", () => {
  it("normalises accent colours to lower-case six-digit hex", () => {
    expect(normalizeAccentColor("#0F8A9E")).toBe("#0f8a9e");
    expect(normalizeAccentColor("  #a1b2c3 ")).toBe("#a1b2c3");
    expect(normalizeAccentColor("#fff")).toBeNull();
    expect(normalizeAccentColor("teal")).toBeNull();
    expect(normalizeAccentColor(null)).toBeNull();
    expect(normalizeAccentColor(42)).toBeNull();
  });

  it("only accepts safe logo URLs", () => {
    expect(isSafeLogoUrl("https://cdn.example.com/logo.png")).toBe(true);
    expect(isSafeLogoUrl("http://example.com/logo.svg")).toBe(true);
    expect(isSafeLogoUrl("/brand/logo.png")).toBe(true);
    expect(isSafeLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeLogoUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isSafeLogoUrl("//evil.example.com/logo.png")).toBe(false);
    expect(isSafeLogoUrl("https://")).toBe(false);
    expect(isSafeLogoUrl("https://exa mple.com/logo.png")).toBe(false);
    expect(isSafeLogoUrl(`https://example.com/${"a".repeat(500)}`)).toBe(false);
    expect(isSafeLogoUrl(undefined)).toBe(false);
  });

  it("builds tenant-scoped portal links without losing query strings or hashes", () => {
    expect(portalHref("/portal", "acme")).toBe("/portal?tenant=acme");
    expect(portalHref("/portal/kb?category=getting-started", "acme")).toBe(
      "/portal/kb?category=getting-started&tenant=acme"
    );
    expect(portalHref("/portal?service=refunds#request", "acme corp")).toBe(
      "/portal?service=refunds&tenant=acme+corp#request"
    );
    expect(portalHref("/portal/kb", null)).toBe("/portal/kb");
    expect(portalHref("/portal/kb", "")).toBe("/portal/kb");
  });

  it("converts hex accents to HSL theme tokens", () => {
    expect(hexToHsl("#0f8a9e")).toEqual({ h: 188, s: 83, l: 34 });
    expect(hexToHsl("not-a-colour")).toBeNull();

    const style = portalAccentStyle("#0f8a9e");
    expect(style["--primary"]).toBe("188 83% 34%");
    expect(style["--ring"]).toBe("188 83% 38%");
    expect(style["--primary-foreground"]).toBe("0 0% 100%");

    // A light accent gets dark foreground text for contrast.
    expect(portalAccentStyle("#fde047")["--primary-foreground"]).toBe("222 47% 11%");
    // Invalid/missing accents fall back to the default teal.
    expect(portalAccentStyle(null)["--primary"]).toBe(portalAccentStyle(DEFAULT_PORTAL_ACCENT)["--primary"]);
  });

  it("applies sensible branding defaults and rejects unsafe logos", () => {
    const branding = buildPortalBranding(
      { name: "Acme Support", slug: "acme" },
      { brandName: "  ", tagline: " We help ", logoUrl: "javascript:alert(1)", accentColor: "#ABCDEF" }
    );
    expect(branding.brandName).toBe("Acme Support");
    expect(branding.tagline).toBe("We help");
    expect(branding.logoUrl).toBeNull();
    expect(branding.accentColor).toBe("#abcdef");
    expect(branding.welcome).toBe(DEFAULT_PORTAL_WELCOME);
    expect(branding.initial).toBe("A");

    const custom = buildPortalBranding(
      { name: "Acme Support", slug: "acme" },
      {
        brandName: "Acme Help",
        welcome: "Hello there",
        supportEmail: "help@acme.ng",
        logoUrl: "/logo.png",
        accentColor: null,
      }
    );
    expect(custom).toMatchObject({
      brandName: "Acme Help",
      welcome: "Hello there",
      supportEmail: "help@acme.ng",
      logoUrl: "/logo.png",
      accentColor: DEFAULT_PORTAL_ACCENT,
      initial: "A",
    });
  });

  it("decides which attachments a customer may see", () => {
    const visible = new Set(["msg-visible"]);
    expect(isAttachmentVisibleToCustomer({ uploaderId: null, messageId: null }, visible)).toBe(true);
    expect(isAttachmentVisibleToCustomer({ uploaderId: "agent-1", messageId: null }, visible)).toBe(false);
    expect(isAttachmentVisibleToCustomer({ uploaderId: "agent-1", messageId: "msg-visible" }, visible)).toBe(true);
    expect(isAttachmentVisibleToCustomer({ uploaderId: "agent-1", messageId: "msg-internal" }, visible)).toBe(false);
  });

  it("formats file sizes and validates UUIDs", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2.5 * 1024)).toBe("2.5 KB");
    expect(formatFileSize(15 * 1024)).toBe("15 KB");
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatFileSize(-1)).toBe("-");
    expect(formatFileSize(Number.NaN)).toBe("-");

    expect(isUuid("00000000-0000-4000-8000-000000000000")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(123)).toBe(false);
  });
});

describe("portal rate limiter", () => {
  it("allows up to the limit in a fixed window, then refuses until reset", () => {
    let now = 1_000_000;
    const limiter = createFixedWindowLimiter({ limit: 2, windowMs: 60_000, now: () => now });

    expect(limiter.consume("1.2.3.4")).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.consume("1.2.3.4")).toMatchObject({ allowed: true, remaining: 0 });

    const denied = limiter.consume("1.2.3.4");
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBe(60);

    // A different visitor has their own bucket.
    expect(limiter.consume("5.6.7.8").allowed).toBe(true);

    // The next window starts fresh.
    now += 60_001;
    expect(limiter.consume("1.2.3.4")).toMatchObject({ allowed: true, remaining: 1 });
  });

  it("caps the number of tracked keys", () => {
    const limiter = createFixedWindowLimiter({ limit: 1, windowMs: 60_000, maxKeys: 2, now: () => 1_000 });
    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("b").allowed).toBe(true);
    expect(limiter.size()).toBe(2);
    expect(limiter.consume("c").allowed).toBe(true);
    expect(limiter.size()).toBeLessThanOrEqual(2);
  });

  it("derives the client address from proxy headers", () => {
    expect(
      clientAddressFromHeaders(
        new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", "x-real-ip": "10.0.0.2" })
      )
    ).toBe("203.0.113.9");
    expect(clientAddressFromHeaders(new Headers({ "x-real-ip": "198.51.100.7" }))).toBe("198.51.100.7");
    expect(clientAddressFromHeaders(new Headers())).toBe("local");
  });
});

describe("portal settings normalisation", () => {
  it("trims portal fields and tolerates malformed settings", () => {
    const settings = getSettings({
      portal: {
        welcome: "  Welcome home  ",
        supportEmail: "  Help@Acme.NG ",
        brandName: "  Acme Help  ",
        tagline: "  Fast support  ",
        logoUrl: "  /logo.png  ",
        accentColor: "#AABBCC",
      },
    });
    expect(settings.portal).toEqual({
      welcome: "Welcome home",
      supportEmail: "Help@Acme.NG",
      brandName: "Acme Help",
      tagline: "Fast support",
      logoUrl: "/logo.png",
      accentColor: "#aabbcc",
    });

    const empty = getSettings({ portal: { accentColor: "not-a-colour" } });
    expect(empty.portal).toEqual({
      welcome: "",
      supportEmail: "",
      brandName: "",
      tagline: "",
      logoUrl: "",
      accentColor: null,
    });

    // Missing/malformed blocks never throw and keep unrelated settings.
    const malformed = getSettings({ portal: "nope", email: null } as unknown);
    expect(malformed.portal.brandName).toBe("");
    expect(malformed.businessHours.days.length).toBeGreaterThan(0);
  });
});
