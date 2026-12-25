/**
 * Customer support portal - live-server HTTP matrix (opt-in).
 *
 * Requires a running dev server + local database:
 *   RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/portal-http.test.ts
 *
 * Covers multi-tenant branding/isolation, scoped KB + services, portal intake
 * (service routing, ticket types, custom fields, JSON + multipart attachments),
 * tracking, replies, customer attachment lifecycle, staff-only file hiding,
 * once-only CSAT and settings validation.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

async function page(path: string): Promise<{ status: number; html: string }> {
  const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
  return { status: res.status, html: await res.text() };
}

function multipart(fields: Record<string, string>, files: Array<{ name: string; body: string }> = []) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.append(key, value);
  for (const file of files) {
    fd.append("attachments", new Blob([file.body], { type: "text/plain" }), file.name);
  }
  return fd;
}

run("customer support portal (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    // ---- Tenant A: branded workspace with catalogue + KB ----
    S.aOwner = new Client("portal-a", BASE);
    const signupA = await S.aOwner.post("/api/auth/signup", {
      company: `Portal A ${suffix}`,
      name: "Portal Owner A",
      email: email("portal-a"),
      password: PASSWORD,
    });
    expect(signupA.status).toBe(201);
    await S.aOwner.login(email("portal-a"), PASSWORD);

    const settingsA = await S.aOwner.get("/api/settings");
    expect(settingsA.status).toBe(200);
    S.aSlug = settingsA.body.slug;

    S.aBrand = `Acme Help ${suffix}`;
    S.aWelcome = `Welcome to Acme support ${suffix}.`;
    S.aSupportEmail = `help.${suffix}@acme.test`;
    const branding = await S.aOwner.patch("/api/settings", {
      portal: {
        brandName: S.aBrand,
        tagline: "Fast, friendly support",
        welcome: S.aWelcome,
        supportEmail: S.aSupportEmail,
        logoUrl: "https://cdn.example.test/acme-logo.png",
        accentColor: "#0F8A9E",
      },
    });
    expect(branding.status).toBe(200);
    expect(branding.body.portal.accentColor).toBe("#0f8a9e");

    const dept = await S.aOwner.post("/api/org/departments", { name: `Portal Ops ${suffix}` });
    expect(dept.status).toBe(201);
    S.aDept = dept.body.department.id;

    const service = await S.aOwner.post("/api/manage/services", {
      name: `Portal refunds ${suffix}`,
      description: "Refunds and billing help",
      departmentId: S.aDept,
    });
    expect(service.status).toBe(201);
    S.aServiceId = service.body.row.id;
    S.aServiceName = service.body.row.name;

    const type = await S.aOwner.post("/api/manage/ticket-types", {
      name: `Refund request ${suffix}`,
      departmentId: S.aDept,
    });
    expect(type.status).toBe(201);
    S.aTypeSlug = type.body.row.slug;

    S.aFieldName = `Order reference ${suffix}`;
    const field = await S.aOwner.post("/api/manage/custom-fields", {
      name: S.aFieldName,
      fieldType: "text",
      isRequired: true,
      departmentId: S.aDept,
    });
    expect(field.status).toBe(201);
    S.aFieldSlug = field.body.row.slug;

    const category = await S.aOwner.post("/api/manage/kb-categories", { name: `Portal billing ${suffix}` });
    expect(category.status).toBe(201);
    S.aCategorySlug = category.body.row.slug;

    S.aArticleTitle = `Portal refund policy ${suffix}`;
    S.aArticleBody = "Refunds are processed within five business days.";
    const article = await S.aOwner.post("/api/manage/kb-articles", {
      title: S.aArticleTitle,
      body: S.aArticleBody,
      categoryId: category.body.row.id,
      published: true,
    });
    expect(article.status).toBe(201);
    S.aArticleSlug = article.body.row.slug;

    // ---- Tenant B: a second branded workspace with its own content ----
    S.bOwner = new Client("portal-b", BASE);
    const signupB = await S.bOwner.post("/api/auth/signup", {
      company: `Portal B ${suffix}`,
      name: "Portal Owner B",
      email: email("portal-b"),
      password: PASSWORD,
    });
    expect(signupB.status).toBe(201);
    await S.bOwner.login(email("portal-b"), PASSWORD);

    const settingsB = await S.bOwner.get("/api/settings");
    expect(settingsB.status).toBe(200);
    S.bSlug = settingsB.body.slug;
    S.bBrand = `Beta Help ${suffix}`;
    const brandingB = await S.bOwner.patch("/api/settings", {
      portal: { brandName: S.bBrand, welcome: "Beta support home", accentColor: "#7c3aed" },
    });
    expect(brandingB.status).toBe(200);

    const bService = await S.bOwner.post("/api/manage/services", { name: `Beta onboarding ${suffix}` });
    expect(bService.status).toBe(201);
    S.bServiceName = bService.body.row.name;

    S.bArticleTitle = `Beta onboarding guide ${suffix}`;
    const bArticle = await S.bOwner.post("/api/manage/kb-articles", {
      title: S.bArticleTitle,
      body: "Welcome to Beta.",
      published: true,
    });
    expect(bArticle.status).toBe(201);

    S.customerEmail = email("portal-customer");
    S.anon = new Client("portal-anon", BASE);
  });

  it("renders tenant-scoped branding on the portal home", async () => {
    const a = await page(`/portal?tenant=${encodeURIComponent(S.aSlug)}`);
    expect(a.status).toBe(200);
    expect(a.html).toContain(S.aBrand);
    expect(a.html).toContain(S.aWelcome);
    expect(a.html).toContain(S.aSupportEmail);
    expect(a.html).toContain(S.aServiceName);
    expect(a.html).toContain(S.aArticleTitle);
    expect(a.html).toContain(S.aFieldName);
    expect(a.html).not.toContain(S.bBrand);

    const b = await page(`/portal?tenant=${encodeURIComponent(S.bSlug)}`);
    expect(b.status).toBe(200);
    expect(b.html).toContain(S.bBrand);
    expect(b.html).toContain(S.bArticleTitle);
    expect(b.html).not.toContain(S.aBrand);
    expect(b.html).not.toContain(S.aArticleTitle);
    expect(b.html).not.toContain(S.aServiceName);

    // An explicit unknown workspace must 404, never fall back to another tenant.
    const missing = await page(`/portal?tenant=does-not-exist-${suffix}`);
    expect(missing.status).toBe(404);
  });

  it("scopes knowledge-base articles, categories and services to the workspace", async () => {
    const kb = await page(`/portal/kb?tenant=${encodeURIComponent(S.aSlug)}`);
    expect(kb.status).toBe(200);
    expect(kb.html).toContain(S.aArticleTitle);
    expect(kb.html).not.toContain(S.bArticleTitle);

    const category = await page(
      `/portal/kb?tenant=${encodeURIComponent(S.aSlug)}&category=${encodeURIComponent(S.aCategorySlug)}`
    );
    expect(category.status).toBe(200);
    expect(category.html).toContain(S.aArticleTitle);

    const article = await page(
      `/portal/kb/${encodeURIComponent(S.aArticleSlug)}?tenant=${encodeURIComponent(S.aSlug)}`
    );
    expect(article.status).toBe(200);
    expect(article.html).toContain(S.aArticleTitle);
    expect(article.html).toContain(S.aArticleBody);

    // The same slug under tenant B is not found.
    const crossTenant = await page(
      `/portal/kb/${encodeURIComponent(S.aArticleSlug)}?tenant=${encodeURIComponent(S.bSlug)}`
    );
    expect(crossTenant.status).toBe(404);

    const services = await page(`/portal/services?tenant=${encodeURIComponent(S.aSlug)}`);
    expect(services.status).toBe(200);
    expect(services.html).toContain(S.aServiceName);
    expect(services.html).not.toContain(S.bServiceName);

    const servicesB = await page(`/portal/services?tenant=${encodeURIComponent(S.bSlug)}`);
    expect(servicesB.status).toBe(200);
    expect(servicesB.html).toContain(S.bServiceName);
    expect(servicesB.html).not.toContain(S.aServiceName);
  });

  it("creates a portal ticket with service routing, ticket type and custom fields", async () => {
    S.ticketSubject = `Portal ticket ${suffix}`;
    const intake = await S.anon.post("/api/portal/tickets", {
      tenant: S.aSlug,
      name: "Portal Customer",
      email: S.customerEmail,
      subject: S.ticketSubject,
      body: "Please refund the duplicate charge.",
      serviceId: S.aServiceId,
      type: S.aTypeSlug,
      customFields: { [S.aFieldSlug]: "ORD-42" },
    });
    expect(intake.status).toBe(201);
    expect(intake.body.ticket.portalToken).toBeTruthy();
    expect(intake.body.portal.slug).toBe(S.aSlug);

    S.ticketId = intake.body.ticket.id;
    S.ticketToken = intake.body.ticket.portalToken;
    S.ticketNumber = intake.body.ticket.number;

    const detail = await S.aOwner.get(`/api/tickets/${S.ticketId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.ticket.channel).toBe("portal");
    expect(detail.body.ticket.serviceId).toBe(S.aServiceId);
    expect(detail.body.ticket.departmentId).toBe(S.aDept);
    expect(detail.body.ticket.type).toBe(S.aTypeSlug);
    expect(detail.body.ticket.customFields[S.aFieldSlug]).toBe("ORD-42");

    // Cross-tenant staff access presents as not found.
    expect((await S.bOwner.get(`/api/tickets/${S.ticketId}`)).status).toBe(404);
  });

  it("tracks, replies and serves the private ticket page to the token holder only", async () => {
    const tracked = await S.anon.post("/api/portal/track", {
      tenant: S.aSlug,
      number: String(S.ticketNumber),
      email: S.customerEmail,
    });
    expect(tracked.status).toBe(200);
    expect(tracked.body.id).toBe(S.ticketId);
    expect(tracked.body.token).toBe(S.ticketToken);

    // The same number/email under another workspace does not resolve.
    expect(
      (
        await S.anon.post("/api/portal/track", {
          tenant: S.bSlug,
          number: String(S.ticketNumber),
          email: S.customerEmail,
        })
      ).status
    ).toBe(404);

    const ticketPage = await page(
      `/portal/tickets/${S.ticketId}?token=${encodeURIComponent(S.ticketToken)}&tenant=${encodeURIComponent(S.aSlug)}`
    );
    expect(ticketPage.status).toBe(200);
    expect(ticketPage.html).toContain(S.ticketSubject);
    expect(ticketPage.html).toContain("ORD-42");
    expect(ticketPage.html).toContain(S.aServiceName);

    // Wrong token, or a workspace that does not own the ticket, is 404.
    expect((await page(`/portal/tickets/${S.ticketId}?token=wrong-token-value`)).status).toBe(404);
    expect(
      (
        await page(
          `/portal/tickets/${S.ticketId}?token=${encodeURIComponent(S.ticketToken)}&tenant=${encodeURIComponent(S.bSlug)}`
        )
      ).status
    ).toBe(404);

    const reply = await S.anon.post(`/api/portal/tickets/${S.ticketId}/reply`, {
      token: S.ticketToken,
      body: "Any update on my refund?",
    });
    expect(reply.status).toBe(201);
    expect(reply.body.message.body).toContain("Any update");

    const after = await S.aOwner.get(`/api/tickets/${S.ticketId}`);
    expect(after.body.messages.some((m: any) => m.body.includes("Any update"))).toBe(true);
  });

  it("uploads, lists, downloads and deletes customer attachments", async () => {
    const upload = await S.anon.raw(`/api/portal/tickets/${S.ticketId}/attachments?token=${encodeURIComponent(S.ticketToken)}`, {
      method: "POST",
      formData: multipart({}, [{ name: "customer-note.txt", body: "customer attachment body" }]),
    });
    expect(upload.status).toBe(201);
    S.customerAttachmentId = upload.body.attachment.id;

    const list = await S.anon.get(
      `/api/portal/tickets/${S.ticketId}/attachments?token=${encodeURIComponent(S.ticketToken)}`
    );
    expect(list.status).toBe(200);
    expect(list.body.attachments.map((a: any) => a.id)).toContain(S.customerAttachmentId);

    const download = await S.anon.get(
      `/api/portal/tickets/${S.ticketId}/attachments/${S.customerAttachmentId}?token=${encodeURIComponent(S.ticketToken)}`
    );
    expect(download.status).toBe(200);
    expect(String(download.body.raw ?? "")).toContain("customer attachment body");

    // The token is the credential: a wrong token cannot reach the file.
    expect(
      (
        await S.anon.get(
          `/api/portal/tickets/${S.ticketId}/attachments/${S.customerAttachmentId}?token=wrong-token-value`
        )
      ).status
    ).toBe(404);

    const remove = await S.anon.raw(
      `/api/portal/tickets/${S.ticketId}/attachments/${S.customerAttachmentId}?token=${encodeURIComponent(S.ticketToken)}`,
      { method: "DELETE" }
    );
    expect(remove.status).toBe(200);

    const after = await S.anon.get(
      `/api/portal/tickets/${S.ticketId}/attachments?token=${encodeURIComponent(S.ticketToken)}`
    );
    expect(after.body.attachments.map((a: any) => a.id)).not.toContain(S.customerAttachmentId);
  });

  it("accepts multipart intake and reply attachments", async () => {
    const intake = await S.anon.raw("/api/portal/tickets", {
      method: "POST",
      formData: multipart(
        {
          tenant: S.aSlug,
          name: "Portal Customer",
          email: S.customerEmail,
          subject: `Portal attachment ticket ${suffix}`,
          body: "See the attached receipt.",
          serviceId: S.aServiceId,
          type: S.aTypeSlug,
          customFields: JSON.stringify({ [S.aFieldSlug]: "ORD-99" }),
        },
        [{ name: "receipt.txt", body: "receipt bytes" }]
      ),
    });
    expect(intake.status).toBe(201);
    expect(intake.body.attachments).toHaveLength(1);
    expect(intake.body.attachments[0].fileName).toBe("receipt.txt");

    const attachedId = intake.body.ticket.id;
    const attachedToken = intake.body.ticket.portalToken;

    const reply = await S.anon.raw(`/api/portal/tickets/${attachedId}/reply`, {
      method: "POST",
      formData: multipart(
        { token: attachedToken, body: "Adding one more file." },
        [{ name: "reply-note.txt", body: "reply attachment body" }]
      ),
    });
    expect(reply.status).toBe(201);
    expect(reply.body.attachments).toHaveLength(1);

    const list = await S.anon.get(
      `/api/portal/tickets/${attachedId}/attachments?token=${encodeURIComponent(attachedToken)}`
    );
    const names = list.body.attachments.map((a: any) => a.fileName);
    expect(names).toContain("receipt.txt");
    expect(names).toContain("reply-note.txt");

    const intakePage = await page(
      `/portal/tickets/${attachedId}?token=${encodeURIComponent(attachedToken)}&tenant=${encodeURIComponent(S.aSlug)}`
    );
    expect(intakePage.status).toBe(200);
    expect(intakePage.html).toContain("receipt.txt");
    expect(intakePage.html).toContain("reply-note.txt");
  });

  it("keeps staff-only attachments hidden from the customer", async () => {
    const staffUpload = await S.aOwner.upload(
      `/api/tickets/${S.ticketId}/attachments`,
      "staff-only.txt",
      "internal staff file"
    );
    expect(staffUpload.status).toBe(201);
    const staffAttachmentId = staffUpload.body.attachment.id;

    const list = await S.anon.get(
      `/api/portal/tickets/${S.ticketId}/attachments?token=${encodeURIComponent(S.ticketToken)}`
    );
    expect(list.status).toBe(200);
    expect(list.body.attachments.map((a: any) => a.id)).not.toContain(staffAttachmentId);

    const download = await S.anon.get(
      `/api/portal/tickets/${S.ticketId}/attachments/${staffAttachmentId}?token=${encodeURIComponent(S.ticketToken)}`
    );
    expect(download.status).toBe(404);
  });

  it("accepts CSAT exactly once and rejects cross-tenant surveys", async () => {
    const resolve = await S.aOwner.patch(`/api/tickets/${S.ticketId}`, { status: "resolved" });
    expect(resolve.status).toBe(200);

    const detail = await S.aOwner.get(`/api/tickets/${S.ticketId}`);
    const csatToken = detail.body.ticket.csatToken;
    expect(csatToken).toBeTruthy();

    const surveyPage = await page(
      `/portal/survey/${encodeURIComponent(csatToken)}?tenant=${encodeURIComponent(S.aSlug)}`
    );
    expect(surveyPage.status).toBe(200);
    expect(surveyPage.html).toContain(S.aBrand);
    expect(surveyPage.html).toContain(S.ticketSubject);

    expect(
      (
        await page(`/portal/survey/${encodeURIComponent(csatToken)}?tenant=${encodeURIComponent(S.bSlug)}`)
      ).status
    ).toBe(404);

    // A workspace reference that does not own the survey is refused.
    expect(
      (
        await S.anon.post("/api/portal/survey", {
          token: csatToken,
          rating: 5,
          comment: "Great support",
          tenant: S.bSlug,
        })
      ).status
    ).toBe(404);

    const submitted = await S.anon.post("/api/portal/survey", {
      token: csatToken,
      rating: 5,
      comment: "Great support",
      tenant: S.aSlug,
    });
    expect(submitted.status).toBe(200);

    const again = await S.anon.post("/api/portal/survey", {
      token: csatToken,
      rating: 1,
      tenant: S.aSlug,
    });
    expect(again.status).toBe(409);

    const after = await page(
      `/portal/tickets/${S.ticketId}?token=${encodeURIComponent(S.ticketToken)}&tenant=${encodeURIComponent(S.aSlug)}`
    );
    expect(after.status).toBe(200);
    expect(after.html).toContain("Great support");
  });

  it("validates portal branding settings and audits the change", async () => {
    const badLogo = await S.aOwner.patch("/api/settings", { portal: { logoUrl: "javascript:alert(1)" } });
    expect(badLogo.status).toBe(400);

    const badAccent = await S.aOwner.patch("/api/settings", { portal: { accentColor: "red" } });
    expect(badAccent.status).toBe(400);

    const badName = await S.aOwner.patch("/api/settings", { portal: { brandName: "x".repeat(121) } });
    expect(badName.status).toBe(400);

    const good = await S.aOwner.patch("/api/settings", {
      portal: { accentColor: "#112233", logoUrl: "/brand/logo.png", tagline: "Always here" },
    });
    expect(good.status).toBe(200);
    expect(good.body.portal).toMatchObject({
      brandName: S.aBrand,
      accentColor: "#112233",
      logoUrl: "/brand/logo.png",
      tagline: "Always here",
    });

    const settings = await S.aOwner.get("/api/settings");
    expect(settings.body.settings.portal.accentColor).toBe("#112233");
    expect(settings.body.settings.portal.logoUrl).toBe("/brand/logo.png");

    // RBAC: only settings managers may change branding.
    const agent = new Client("portal-agent", BASE);
    const invite = await S.aOwner.post("/api/agents/invite", {
      name: "Portal Agent",
      email: email("portal-agent"),
      roleKey: "agent",
      scopeType: "tenant",
    });
    expect(invite.status).toBe(201);
    const inviteToken = String(invite.body.link).split("/invite/")[1];
    expect((await agent.post(`/api/invite/${inviteToken}`, { name: "Portal Agent", password: PASSWORD })).status).toBe(201);
    await agent.login(email("portal-agent"), PASSWORD);
    expect((await agent.patch("/api/settings", { portal: { brandName: "Nope" } })).status).toBe(403);
  });

  it("gates custom fields and attachments behind their feature flags", async () => {
    const off = await S.aOwner.patch("/api/settings", {
      features: { customFields: false, attachments: false },
    });
    expect(off.status).toBe(200);

    try {
      const withFields = await S.anon.post("/api/portal/tickets", {
        tenant: S.aSlug,
        name: "Portal Customer",
        email: email("portal-flag-cf"),
        subject: `Flagged custom field ${suffix}`,
        body: "x",
        customFields: { [S.aFieldSlug]: "ORD-1" },
      });
      expect(withFields.status).toBe(400);

      const withFile = await S.anon.raw("/api/portal/tickets", {
        method: "POST",
        formData: multipart(
          {
            tenant: S.aSlug,
            name: "Portal Customer",
            email: email("portal-flag-file"),
            subject: `Flagged attachment ${suffix}`,
            body: "x",
          },
          [{ name: "flagged.txt", body: "x" }]
        ),
      });
      expect(withFile.status).toBe(400);

      const home = await page(`/portal?tenant=${encodeURIComponent(S.aSlug)}`);
      expect(home.status).toBe(200);
      expect(home.html).not.toContain(S.aFieldName);
      expect(home.html).not.toContain("Attachments (optional)");
    } finally {
      const on = await S.aOwner.patch("/api/settings", {
        features: { customFields: true, attachments: true },
      });
      expect(on.status).toBe(200);
    }
  });
});
