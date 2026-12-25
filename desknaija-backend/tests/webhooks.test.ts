/**
 * Phase 2b — outbound webhooks: pure unit tests (no DB, no network).
 */
import { describe, expect, it } from "vitest";
import {
  WEBHOOK_MAX_ATTEMPTS,
  allowPrivateWebhookTargets,
  ipBlockReason,
  normalizeWebhookEvents,
  planWebhookDelivery,
  signWebhook,
  validateWebhookUrl,
  validateWebhookUrlResolved,
  verifyWebhookSignature,
  webhookEventForTicketEvent,
  webhookMatchesEvent,
} from "@/lib/webhooks/signature";

describe("webhook signatures", () => {
  it("signs '<timestamp>.<body>' with HMAC-SHA256 and verifies in constant time", () => {
    const body = JSON.stringify({ id: "evt_1", type: "ticket.created" });
    const signature = signWebhook("whsec_test_secret", 1_700_000_000, body);
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);

    expect(
      verifyWebhookSignature({
        secret: "whsec_test_secret",
        timestamp: 1_700_000_000,
        body,
        signature,
        nowSeconds: 1_700_000_010,
      })
    ).toBe(true);

    // Tampered body, wrong secret, tampered signature and missing signature all fail.
    expect(
      verifyWebhookSignature({
        secret: "whsec_test_secret",
        timestamp: 1_700_000_000,
        body: body + " ",
        signature,
        nowSeconds: 1_700_000_010,
      })
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: "whsec_other",
        timestamp: 1_700_000_000,
        body,
        signature,
        nowSeconds: 1_700_000_010,
      })
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: "whsec_test_secret",
        timestamp: 1_700_000_000,
        body,
        signature: signature.slice(0, -1) + (signature.endsWith("a") ? "b" : "a"),
        nowSeconds: 1_700_000_010,
      })
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: "whsec_test_secret",
        timestamp: 1_700_000_000,
        body,
        signature: "",
        nowSeconds: 1_700_000_010,
      })
    ).toBe(false);
  });

  it("rejects stale or future timestamps outside the tolerance window", () => {
    const body = "{}";
    const ts = 1_700_000_000;
    const signature = signWebhook("whsec_x", ts, body);
    expect(
      verifyWebhookSignature({ secret: "whsec_x", timestamp: ts, body, signature, nowSeconds: ts + 300 })
    ).toBe(true);
    expect(
      verifyWebhookSignature({ secret: "whsec_x", timestamp: ts, body, signature, nowSeconds: ts + 301 })
    ).toBe(false);
    expect(
      verifyWebhookSignature({ secret: "whsec_x", timestamp: ts, body, signature, nowSeconds: ts - 301 })
    ).toBe(false);
    expect(
      verifyWebhookSignature({ secret: "whsec_x", timestamp: "not-a-number", body, signature, nowSeconds: ts })
    ).toBe(false);
    // A different timestamp changes the signed payload.
    expect(
      verifyWebhookSignature({ secret: "whsec_x", timestamp: ts + 1, body, signature, nowSeconds: ts + 1 })
    ).toBe(false);
  });
});

describe("webhook event mapping", () => {
  it("maps internal ticket event types to public webhook events", () => {
    expect(webhookEventForTicketEvent("created")).toBe("ticket.created");
    expect(webhookEventForTicketEvent("reply")).toBe("ticket.replied");
    expect(webhookEventForTicketEvent("note")).toBe("ticket.note_added");
    expect(webhookEventForTicketEvent("customer_reply")).toBe("ticket.customer_replied");
    expect(webhookEventForTicketEvent("reopened")).toBe("ticket.reopened");
    expect(webhookEventForTicketEvent("updated")).toBe("ticket.updated");
    expect(webhookEventForTicketEvent("transferred")).toBe("ticket.transferred");
    expect(webhookEventForTicketEvent("automation")).toBe("ticket.automation");
    expect(webhookEventForTicketEvent("unknown_type")).toBeNull();
  });

  it("splits SLA events into at-risk and breached using the alert kinds", () => {
    expect(webhookEventForTicketEvent("sla", { kinds: ["fr_at_risk"] })).toBe("ticket.sla_at_risk");
    expect(webhookEventForTicketEvent("sla", { kinds: ["fr_breached"] })).toBe("ticket.sla_breached");
    expect(webhookEventForTicketEvent("sla", { kinds: ["fr_at_risk", "res_breached"] })).toBe("ticket.sla_breached");
    expect(webhookEventForTicketEvent("sla", {})).toBe("ticket.sla_at_risk");
    expect(webhookEventForTicketEvent("sla")).toBe("ticket.sla_at_risk");
  });

  it("matches subscriptions with explicit events or the wildcard only", () => {
    expect(webhookMatchesEvent(["ticket.created"], "ticket.created")).toBe(true);
    expect(webhookMatchesEvent(["ticket.created"], "ticket.updated")).toBe(false);
    expect(webhookMatchesEvent(["*"], "ticket.sla_breached")).toBe(true);
    expect(webhookMatchesEvent("ticket.created", "ticket.created")).toBe(false);
    expect(webhookMatchesEvent(null, "ticket.created")).toBe(false);
    expect(webhookMatchesEvent([], "ticket.created")).toBe(false);
  });

  it("normalizes event subscriptions, dropping duplicates and rejecting unknown names", () => {
    expect(normalizeWebhookEvents(["ticket.created", "ticket.created", "ticket.updated"])).toEqual([
      "ticket.created",
      "ticket.updated",
    ]);
    expect(normalizeWebhookEvents(["*"])).toEqual(["*"]);
    expect(normalizeWebhookEvents(["ticket.created", "ticket.hacked"])).toBeNull();
    expect(normalizeWebhookEvents([])).toBeNull();
    expect(normalizeWebhookEvents("ticket.created")).toBeNull();
    expect(normalizeWebhookEvents([42])).toBeNull();
  });
});

describe("webhook delivery retry planning", () => {
  const now = new Date("2026-12-18T10:00:00.000Z");

  it("marks a 2xx outcome as success and delivered now", () => {
    const plan = planWebhookDelivery({
      attempts: 0,
      maxAttempts: WEBHOOK_MAX_ATTEMPTS,
      outcome: { ok: true, responseStatus: 204 },
      now,
    });
    expect(plan).toEqual({ status: "success", attempts: 1, nextAttemptAt: now, deliveredAt: now, error: null });
  });

  it("backs off exponentially (60s, 5m, 30m, 2h, 6h) before marking failed on the final attempt", () => {
    const delays: number[] = [];
    let attempts = 0;
    for (let i = 0; i < WEBHOOK_MAX_ATTEMPTS; i++) {
      const plan = planWebhookDelivery({
        attempts,
        maxAttempts: WEBHOOK_MAX_ATTEMPTS,
        outcome: { ok: false, responseStatus: 503 },
        now,
      });
      attempts = plan.attempts;
      if (i < WEBHOOK_MAX_ATTEMPTS - 1) {
        expect(plan.status).toBe("retrying");
        expect(plan.deliveredAt).toBeNull();
        expect(plan.error).toBe("HTTP 503");
        delays.push((plan.nextAttemptAt.getTime() - now.getTime()) / 1000);
      } else {
        expect(plan.status).toBe("failed");
        expect(plan.deliveredAt).toBeNull();
        expect(plan.attempts).toBe(WEBHOOK_MAX_ATTEMPTS);
      }
    }
    expect(delays).toEqual([60, 300, 1800, 7200, 21600]);
  });

  it("uses the explicit error when provided and respects custom maxAttempts", () => {
    const plan = planWebhookDelivery({
      attempts: 0,
      maxAttempts: 1,
      outcome: { ok: false, error: "connection refused" },
      now,
    });
    expect(plan).toMatchObject({ status: "failed", attempts: 1, error: "connection refused" });
  });
});

describe("webhook URL safety (SSRF guard)", () => {
  it("accepts public https URLs everywhere", () => {
    const result = validateWebhookUrl("https://hooks.example.ng/desknaija?team=support");
    expect(result).toEqual({ ok: true, url: "https://hooks.example.ng/desknaija?team=support" });
    expect(validateWebhookUrl("https://8.8.8.8/hook").ok).toBe(true);
    expect(validateWebhookUrl("https://[2606:4700:4700::1111]/hook").ok).toBe(true);
  });

  it("requires https outside development", () => {
    expect(validateWebhookUrl("http://hooks.example.ng/x").ok).toBe(false);
    expect(validateWebhookUrl("http://hooks.example.ng/x", { allowPrivate: true }).ok).toBe(true);
    expect(validateWebhookUrl("ftp://hooks.example.ng/x", { allowPrivate: true }).ok).toBe(false);
    expect(validateWebhookUrl("not a url").ok).toBe(false);
    expect(validateWebhookUrl("").ok).toBe(false);
  });

  it("rejects embedded credentials, localhost and internal hostnames", () => {
    expect(validateWebhookUrl("https://user:pass@hooks.example.ng/x").ok).toBe(false);
    for (const url of [
      "https://localhost/x",
      "https://api.localhost/x",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://metadata/x",
      "https://printer.local/x",
      "https://service.internal/x",
    ]) {
      expect(validateWebhookUrl(url).ok).toBe(false);
      expect(validateWebhookUrl(url, { allowPrivate: true }).ok).toBe(false);
    }
    // Single-label hostnames are rejected in production mode.
    expect(validateWebhookUrl("https://intranet/x").ok).toBe(false);
    expect(validateWebhookUrl("https://intranet/x", { allowPrivate: true }).ok).toBe(true);
  });

  it("blocks private, loopback, link-local, CGNAT, metadata and reserved IPv4 ranges", () => {
    const blocked = [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "198.18.0.1",
      "192.0.2.1",
    ];
    for (const ip of blocked) {
      expect(validateWebhookUrl(`https://${ip}/hook`).ok, ip).toBe(false);
    }
    // Not private: adjacent public ranges.
    for (const ip of ["172.15.0.1", "172.32.0.1", "100.128.0.1", "192.169.1.1", "1.1.1.1"]) {
      expect(validateWebhookUrl(`https://${ip}/hook`).ok, ip).toBe(true);
    }
  });

  it("blocks private IPv6, IPv4-mapped IPv6 and link-local targets", () => {
    for (const ip of ["[::1]", "[::]", "[fc00::1]", "[fd12:3456::1]", "[fe80::1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]"]) {
      expect(validateWebhookUrl(`https://${ip}/hook`).ok, ip).toBe(false);
    }
    expect(ipBlockReason("::ffff:10.0.0.1", false)).toBeTruthy();
    expect(ipBlockReason("2606:4700:4700::1111", false)).toBeNull();
  });

  it("allows private targets for local development only, but never link-local", () => {
    expect(validateWebhookUrl("http://127.0.0.1:4100/hook", { allowPrivate: true }).ok).toBe(true);
    expect(validateWebhookUrl("http://192.168.1.20:8080/hook", { allowPrivate: true }).ok).toBe(true);
    expect(validateWebhookUrl("https://[fe80::1]/hook", { allowPrivate: true }).ok).toBe(false);
    expect(validateWebhookUrl("https://[fc00::1]/hook", { allowPrivate: true }).ok).toBe(true);
    expect(validateWebhookUrl("http://169.254.169.254/latest/meta-data/", { allowPrivate: true }).ok).toBe(false);
    expect(allowPrivateWebhookTargets({ NODE_ENV: "development" })).toBe(true);
    expect(allowPrivateWebhookTargets({ NODE_ENV: "production" })).toBe(false);
    expect(allowPrivateWebhookTargets({ NODE_ENV: "production", WEBHOOK_ALLOW_PRIVATE: "1" })).toBe(true);
    expect(allowPrivateWebhookTargets({ NODE_ENV: "development", WEBHOOK_ALLOW_PRIVATE: "0" })).toBe(false);
  });

  it("resolves DNS in production and rejects hostnames pointing at private addresses", async () => {
    const ok = await validateWebhookUrlResolved("https://hooks.example.ng/x", {
      resolve: async () => ["93.184.216.34"],
    });
    expect(ok.ok).toBe(true);

    const rebinding = await validateWebhookUrlResolved("https://hooks.example.ng/x", {
      resolve: async () => ["93.184.216.34", "10.0.0.7"],
    });
    expect(rebinding.ok).toBe(false);

    const metadata = await validateWebhookUrlResolved("https://hooks.example.ng/x", {
      resolve: async () => ["169.254.169.254"],
    });
    expect(metadata.ok).toBe(false);

    const failed = await validateWebhookUrlResolved("https://hooks.example.ng/x", {
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toMatch(/could not be resolved/i);

    // In development mode DNS is not consulted.
    const dev = await validateWebhookUrlResolved("http://127.0.0.1:9000/x", {
      allowPrivate: true,
      resolve: async () => ["127.0.0.1"],
    });
    expect(dev.ok).toBe(true);
  });
});
