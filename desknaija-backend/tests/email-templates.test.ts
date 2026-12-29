/**
 * Branded email template tests (no DB, no network): brand resolution, URL
 * safety, HTML escaping, responsive layout pieces, plain-text fallback and the
 * legacy body adapter.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMAIL_ACCENT,
  contrastTextFor,
  emailPreheader,
  escapeEmailHtml,
  mixHexColor,
  normalizeEmailAccent,
  renderBrandedEmail,
  renderBrandedEmailText,
  resolveEmailBrand,
  safeEmailLogoUrl,
  safeEmailUrl,
  type EmailBrand,
} from "@/lib/email-templates";
import { formatFromAddress, legacyEmailContent } from "@/lib/services/email";

const BRAND: EmailBrand = {
  brandName: "Naija Support",
  workspaceName: "Acme Ltd",
  tagline: "Always here to help",
  logoUrl: "https://cdn.acme.ng/logo.png",
  accentColor: "#0f766e",
  supportEmail: "help@acme.ng",
  appUrl: "https://desk.acme.ng",
};

describe("email brand resolution", () => {
  it("uses portal branding when present and falls back to the workspace", () => {
    const branded = resolveEmailBrand({
      workspaceName: "Acme Ltd",
      portal: {
        brandName: "Naija Support",
        tagline: "Always here to help",
        logoUrl: "https://cdn.acme.ng/logo.png",
        accentColor: "#0F766E",
        supportEmail: " Help@Acme.NG ",
      },
      appUrl: "https://desk.acme.ng",
    });
    expect(branded).toMatchObject({
      brandName: "Naija Support",
      workspaceName: "Acme Ltd",
      tagline: "Always here to help",
      logoUrl: "https://cdn.acme.ng/logo.png",
      accentColor: "#0f766e",
      supportEmail: "help@acme.ng",
    });

    const plain = resolveEmailBrand({
      workspaceName: "Solo Workspace",
      portal: null,
      appUrl: "https://desk.acme.ng",
    });
    expect(plain).toMatchObject({
      brandName: "Solo Workspace",
      workspaceName: "Solo Workspace",
      accentColor: DEFAULT_EMAIL_ACCENT,
      logoUrl: null,
      supportEmail: null,
    });

    const unnamed = resolveEmailBrand({ appUrl: "https://desk.acme.ng" });
    expect(unnamed.brandName).toBe("DeskNaija");
  });

  it("resolves relative logos against the app URL and drops unsafe ones", () => {
    expect(
      resolveEmailBrand({
        workspaceName: "Acme",
        portal: { logoUrl: "/brand/logo.png" },
        appUrl: "https://desk.acme.ng",
      }).logoUrl,
    ).toBe("https://desk.acme.ng/brand/logo.png");

    for (const bad of [
      "javascript:alert(1)",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "//evil.example/logo.png",
      "http://has space/logo.png",
      "ftp://acme.ng/logo.png",
    ]) {
      expect(safeEmailLogoUrl(bad, "https://desk.acme.ng")).toBeNull();
    }
  });

  it("drops a malformed support email and normalises accents", () => {
    const brand = resolveEmailBrand({
      workspaceName: "Acme",
      portal: { supportEmail: "not-an-email", accentColor: "purple" },
      appUrl: "https://desk.acme.ng",
    });
    expect(brand.supportEmail).toBeNull();
    expect(brand.accentColor).toBe(DEFAULT_EMAIL_ACCENT);
    expect(normalizeEmailAccent("#ABCDEF")).toBe("#abcdef");
    expect(normalizeEmailAccent("rgb(0,0,0)")).toBe(DEFAULT_EMAIL_ACCENT);
  });
});

describe("link and URL safety", () => {
  it("accepts http(s), mailto and same-origin paths", () => {
    expect(safeEmailUrl("https://desk.acme.ng/invite/abc")).toBe(
      "https://desk.acme.ng/invite/abc",
    );
    expect(safeEmailUrl("http://localhost:3000/reset")).toBe(
      "http://localhost:3000/reset",
    );
    expect(safeEmailUrl("mailto:help@acme.ng")).toBe("mailto:help@acme.ng");
    expect(safeEmailUrl("/dashboard/tickets/1", "https://desk.acme.ng")).toBe(
      "https://desk.acme.ng/dashboard/tickets/1",
    );
  });

  it("rejects unsafe schemes, protocol-relative URLs and whitespace/control chars", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//evil.example/phish",
      "vbscript:msgbox(1)",
      "https://desk.acme.ng/line\nbreak",
      "https://desk.acme.ng/has space",
      "mailto:not-an-email",
      "",
      null,
      undefined,
    ]) {
      expect(safeEmailUrl(bad, "https://desk.acme.ng")).toBeNull();
    }
    expect(safeEmailUrl("/relative", undefined)).toBeNull();
    expect(safeEmailUrl("/relative", "javascript:alert(1)")).toBeNull();
  });
});

describe("colour helpers", () => {
  it("mixes toward white/black and picks readable button text", () => {
    expect(mixHexColor("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixHexColor("#0f766e", "#000000", 0)).toBe("#0f766e");
    expect(contrastTextFor("#0f766e")).toBe("#ffffff");
    expect(contrastTextFor("#facc15")).toBe("#101828");
  });
});

describe("renderBrandedEmail", () => {
  const content = {
    eyebrow: "You're invited",
    heading: "Join Acme Ltd on DeskNaija",
    greeting: "Hi Ada,",
    paragraphs: [
      "Ngozi invited you to join Acme Ltd as a support agent.",
      "Accept your invitation to set up your password.",
    ],
    details: [
      { label: "Workspace", value: "Acme Ltd" },
      { label: "Role", value: "Support agent" },
      { label: "Expires", value: "In 7 days" },
    ],
    callout: {
      title: "Keep this invitation private",
      body: "This link is unique to you.",
    },
    cta: { label: "Accept invitation", url: "/invite/abc123" },
    footnote: "If you weren't expecting this, ignore this email.",
  };

  it("renders a complete branded, responsive HTML email", () => {
    const { html, preheader } = renderBrandedEmail({
      brand: BRAND,
      content,
      subject: "You're invited to Acme Ltd",
      year: 2026,
    });

    expect(preheader).toBe(
      "Ngozi invited you to join Acme Ltd as a support agent.",
    );
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('name="viewport"');
    expect(html).toContain('class="email-shell"');
    expect(html).toContain("@media only screen and (max-width: 620px)");
    expect(html).toContain("Naija Support");
    expect(html).toContain("Acme Ltd");
    expect(html).toContain('src="https://cdn.acme.ng/logo.png"');
    expect(html).toContain('alt="Naija Support"');
    expect(html).toContain("You&#39;re invited");
    expect(html).toContain("#0f766e");
    expect(html).toContain("Join Acme Ltd on DeskNaija");
    expect(html).toContain("Hi Ada,");
    expect(html).toContain("Support agent");
    expect(html).toContain("Keep this invitation private");
    expect(html).toContain('href="https://desk.acme.ng/invite/abc123"');
    expect(html).toContain(">Accept invitation</a>");
    expect(html).toContain('href="mailto:help@acme.ng"');
    expect(html).toContain("© 2026 Naija Support · Powered by");
    expect(html).toContain("https://desk.acme.ng");
    // Hidden preheader block for inbox previews.
    expect(html).toContain("display:none;font-size:1px");
  });

  it("falls back to a monogram tile when there is no logo", () => {
    const { html } = renderBrandedEmail({
      brand: {
        ...BRAND,
        logoUrl: null,
        brandName: "Zeta Desk",
        workspaceName: "Zeta Desk",
        tagline: "Always here to help",
      },
      content: { heading: "Hello" },
      subject: "Hello",
      year: 2026,
    });
    expect(html).toContain(">Z</td>");
    expect(html).not.toContain("<img");
    expect(html).toContain("Zeta Desk");
    expect(html).toContain("Always here to help");
  });

  it("escapes every dynamic value and refuses unsafe CTA URLs", () => {
    const { html, text } = renderBrandedEmail({
      brand: {
        ...BRAND,
        brandName: '<img src=x onerror="alert(1)">',
        workspaceName: "Acme & Sons <b>",
      },
      content: {
        eyebrow: "<b>eyebrow</b>",
        heading: "<script>alert('x')</script>",
        greeting: 'Hi "Ada" & <friends>,',
        paragraphs: ["Line 1\nLine 2 <b>bold</b>"],
        details: [{ label: "Role", value: "<i>Admin</i>" }],
        quote: "Quote <script>bad()</script>",
        callout: { title: "<u>Note</u>", body: "Body & <stuff>" },
        cta: { label: "Click <me>", url: "javascript:alert(1)" },
        footnote: "Foot <note>",
      },
      subject: "Subject <x>",
      year: 2026,
    });

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>eyebrow");
    expect(html).not.toContain("<i>Admin</i>");
    expect(html).not.toContain("javascript:alert");
    expect(html).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Acme &amp; Sons &lt;b&gt;");
    expect(html).toContain("Line 1<br/>Line 2 &lt;b&gt;bold&lt;/b&gt;");
    // Unsafe CTA is omitted entirely (no button, no fallback URL).
    expect(html).not.toContain("Click &lt;me&gt;");
    expect(text).not.toContain("javascript:alert");
  });

  it("renders the quote, callout tones and sign-off", () => {
    const { html } = renderBrandedEmail({
      brand: BRAND,
      content: {
        heading: "Update",
        quote: "First line\nSecond line",
        callout: { title: "Heads up", body: "Expires soon", tone: "warning" },
        cta: { label: "Open", url: "https://desk.acme.ng/x" },
        signOff: "— The Naija Support team",
      },
      subject: "Update",
      year: 2026,
    });
    expect(html).toContain("First line<br/>Second line");
    expect(html).toContain("#fff7e6");
    expect(html).toContain("Expires soon");
    expect(html).toContain("— The Naija Support team");
    expect(html).toContain("Open");
  });
});

describe("plain-text fallback and legacy adapter", () => {
  it("derives readable plain text from structured content", () => {
    const brand: EmailBrand = { ...BRAND };
    const text = renderBrandedEmailText(
      brand,
      {
        eyebrow: "Password reset",
        heading: "Reset your password",
        greeting: "Hi Ada,",
        paragraphs: ["First paragraph."],
        quote: "Quoted line",
        details: [{ label: "Ticket", value: "#42" }],
        callout: { title: "Note", body: "Expires in 1 hour" },
        cta: { label: "Reset password", url: "https://desk.acme.ng/reset/1" },
        signOff: "— Naija Support",
        footnote: "Ignore if unexpected.",
      },
      2026,
    );
    expect(text).toContain("PASSWORD RESET");
    expect(text).toContain("Reset your password");
    expect(text).toContain("Hi Ada,");
    expect(text).toContain("First paragraph.");
    expect(text).toContain("Quoted line");
    expect(text).toContain("Ticket: #42");
    expect(text).toContain("Note: Expires in 1 hour");
    expect(text).toContain("Reset password:\nhttps://desk.acme.ng/reset/1");
    expect(text).toContain("— Naija Support");
    expect(text).toContain("Ignore if unexpected.");
    expect(text).toContain("Naija Support · Acme Ltd");
    expect(text).toContain("Questions? help@acme.ng");
    expect(text).toContain("© 2026 Naija Support · Powered by DeskNaija");
    expect(text).not.toMatch(/<[a-z][^>]*>/i);
  });

  it("converts a legacy plain body into paragraph content", () => {
    expect(legacyEmailContent("Subject", "Line one.\n\nLine two.\n\n")).toEqual({
      heading: "Subject",
      paragraphs: ["Line one.", "Line two."],
    });
  });

  it("derives preheaders, truncating long text", () => {
    expect(emailPreheader({ heading: "Hi", preheader: "Short" })).toBe("Short");
    const long = emailPreheader({ heading: "Hi", paragraphs: ["x".repeat(200)] });
    expect(long.length).toBe(140);
    expect(long.endsWith("…")).toBe(true);
    expect(emailPreheader({ heading: "Only heading" })).toBe("Only heading");
  });

  it("escapes HTML entities and keeps display-name formatting intact", () => {
    expect(escapeEmailHtml(`A & B <c> "d" 'e'`)).toBe(
      "A &amp; B &lt;c&gt; &quot;d&quot; &#39;e&#39;",
    );
    expect(formatFromAddress("Naija Support", "help@acme.ng")).toBe(
      "Naija Support <help@acme.ng>",
    );
  });
});
