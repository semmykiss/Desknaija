/**
 * Phase 6 unit tests (no database, no network).
 *
 * Covers the Embedded Signup config parsing, dialog URL construction, state
 * hashing, authorization-code exchange (incl. long-lived token fallback) and
 * WhatsApp business/phone-number asset enumeration with injected fetch.
 */
import { describe, expect, it, vi } from "vitest";
import {
  buildWhatsAppEmbeddedSignupUrl,
  embeddedSignupConfigured,
  exchangeWhatsAppSignupCode,
  getEmbeddedSignupConfig,
  hashSignupState,
  listWhatsAppSignupAssets,
  parseWhatsAppGraphList,
  parseWhatsAppSignupBusinesses,
  parseWhatsAppSignupPhoneNumbers,
  whatsappSignupRedirectUrl,
  type EmbeddedSignupConfig,
} from "@/lib/channels/whatsapp-signup";

const CONFIG: EmbeddedSignupConfig = {
  appId: "123456789",
  appSecret: "app-secret",
  configId: "987654321",
  graphVersion: "v27.0",
  graphBaseUrl: "https://graph.facebook.com",
};

const ENV = {
  META_APP_ID: "123456789",
  META_APP_SECRET: "app-secret",
  META_EMBEDDED_SIGNUP_CONFIG_ID: "987654321",
};

describe("embedded signup config", () => {
  it("reads Meta app + config ids with Graph defaults", () => {
    const config = getEmbeddedSignupConfig(ENV);
    expect(config).toEqual({
      appId: "123456789",
      appSecret: "app-secret",
      configId: "987654321",
      graphVersion: "v27.0",
      graphBaseUrl: "https://graph.facebook.com",
    });
    const overridden = getEmbeddedSignupConfig({
      ...ENV,
      GRAPH_API_BASE: "http://127.0.0.1:4010/",
      WHATSAPP_GRAPH_API_VERSION: "v21.0",
      WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: "ignored",
    });
    expect(overridden.graphBaseUrl).toBe("http://127.0.0.1:4010");
    expect(overridden.graphVersion).toBe("v21.0");
    expect(overridden.configId).toBe("987654321");
  });

  it("requires numeric app id, secret and numeric config id", () => {
    expect(embeddedSignupConfigured(CONFIG)).toBe(true);
    expect(
      embeddedSignupConfigured({ ...CONFIG, appId: "placeholder" }),
    ).toBe(false);
    expect(embeddedSignupConfigured({ ...CONFIG, appSecret: null })).toBe(
      false,
    );
    expect(
      embeddedSignupConfigured({ ...CONFIG, configId: null }),
    ).toBe(false);
    expect(
      embeddedSignupConfigured({ ...CONFIG, configId: "abc" }),
    ).toBe(false);
  });

  it("builds the redirect URL from an override or NEXTAUTH_URL", () => {
    expect(
      whatsappSignupRedirectUrl({
        WHATSAPP_SIGNUP_REDIRECT_URL: "https://desk.example.ng/custom",
      }),
    ).toBe("https://desk.example.ng/custom");
    expect(
      whatsappSignupRedirectUrl({ NEXTAUTH_URL: "https://desk.example.ng/" }),
    ).toBe(
      "https://desk.example.ng/api/manage/channels/whatsapp/embedded-signup/callback",
    );
    expect(whatsappSignupRedirectUrl({})).toContain(
      "/api/manage/channels/whatsapp/embedded-signup/callback",
    );
  });
});

describe("embedded signup dialog + state", () => {
  it("builds the Meta dialog URL with config id and WhatsApp scopes", () => {
    const url = buildWhatsAppEmbeddedSignupUrl({
      config: CONFIG,
      state: "state-abc",
      redirectUri: "https://desk.example.ng/cb",
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://www.facebook.com/v27.0/dialog/oauth",
    );
    expect(parsed.searchParams.get("client_id")).toBe("123456789");
    expect(parsed.searchParams.get("config_id")).toBe("987654321");
    expect(parsed.searchParams.get("redirect_uri")).toBe(
      "https://desk.example.ng/cb",
    );
    expect(parsed.searchParams.get("state")).toBe("state-abc");
    expect(parsed.searchParams.get("response_type")).toBe("code");
    const scope = parsed.searchParams.get("scope") ?? "";
    expect(scope).toContain("whatsapp_business_messaging");
    expect(scope).toContain("whatsapp_business_management");
    expect(scope).not.toContain("app-secret");
    expect(() =>
      buildWhatsAppEmbeddedSignupUrl({
        config: { ...CONFIG, configId: null },
        state: "s",
        redirectUri: "r",
      }),
    ).toThrow(/not configured/);
  });

  it("hashes state deterministically", () => {
    expect(hashSignupState("abc")).toBe(hashSignupState("abc"));
    expect(hashSignupState("abc")).not.toBe(hashSignupState("abd"));
    expect(hashSignupState("abc")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("embedded signup code exchange", () => {
  it("exchanges the code and upgrades to a long-lived token", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const value = String(url);
      urls.push(value);
      if (value.includes("grant_type=fb_exchange_token")) {
        return new Response(JSON.stringify({ access_token: "long-token" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ access_token: "short-token" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const result = await exchangeWhatsAppSignupCode({
      config: CONFIG,
      code: "code-1",
      redirectUri: "https://desk.example.ng/cb",
      fetchImpl,
    });
    expect(result.accessToken).toBe("long-token");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("client_id=123456789");
    expect(urls[0]).toContain("code=code-1");
    // The secret is in the POST body params, not logged elsewhere; the URL
    // carries client_secret as Graph requires for this exchange.
    expect(urls[0]).not.toContain("long-token");
  });

  it("keeps the short-lived token when the upgrade fails", async () => {
    const fetchImpl = vi.fn(async (url: string | URL) => {
      if (String(url).includes("grant_type=fb_exchange_token")) {
        throw new Error("network down");
      }
      return new Response(JSON.stringify({ access_token: "short-token" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const result = await exchangeWhatsAppSignupCode({
      config: CONFIG,
      code: "c",
      redirectUri: "r",
      fetchImpl,
    });
    expect(result.accessToken).toBe("short-token");
  });

  it("surfaces provider errors", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "Invalid code" } }),
          { status: 400 },
        ),
    ) as unknown as typeof fetch;
    await expect(
      exchangeWhatsAppSignupCode({
        config: CONFIG,
        code: "bad",
        redirectUri: "r",
        fetchImpl,
      }),
    ).rejects.toThrow(/Invalid code/);
  });
});

describe("embedded signup asset parsing", () => {
  it("parses list responses defensively", () => {
    expect(
      parseWhatsAppGraphList({ data: [{ id: "a" }, null, "x"] }),
    ).toEqual([{ id: "a" }]);
    expect(parseWhatsAppGraphList(null)).toEqual([]);
    expect(
      parseWhatsAppSignupBusinesses({
        data: [{ id: "biz-1", name: "Acme" }, { name: "no id" }],
      }),
    ).toEqual([{ id: "biz-1", name: "Acme" }]);
    expect(
      parseWhatsAppSignupPhoneNumbers(
        {
          data: [
            {
              id: "phone-1",
              display_phone_number: "2348000000099",
              verified_name: "Acme Ltd",
            },
            { id: "" },
          ],
        },
        "waba-1",
        "Main WABA",
      ),
    ).toEqual([
      {
        wabaId: "waba-1",
        wabaName: "Main WABA",
        phoneNumberId: "phone-1",
        displayNumber: "2348000000099",
        verifiedName: "Acme Ltd",
      },
    ]);
  });

  it("enumerates businesses -> WABAs -> phone numbers with bearer auth", async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const value = String(url);
      calls.push({
        url: value,
        auth: (init?.headers as Record<string, string>)?.authorization,
      });
      const body = (data: unknown) =>
        new Response(JSON.stringify(data), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      if (value.includes("/me/businesses")) {
        return body({ data: [{ id: "biz-1", name: "Acme" }] });
      }
      if (value.includes("/owned_whatsapp_business_accounts")) {
        return body({ data: [{ id: "waba-1", name: "Main WABA" }] });
      }
      if (value.includes("/phone_numbers")) {
        return body({
          data: [
            {
              id: "phone-1",
              display_phone_number: "2348000000099",
              verified_name: "Acme Ltd",
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const assets = await listWhatsAppSignupAssets({
      config: { ...CONFIG, graphBaseUrl: "https://graph.facebook.com" },
      accessToken: "token-1",
      fetchImpl,
    });
    expect(assets).toEqual([
      {
        wabaId: "waba-1",
        wabaName: "Main WABA",
        phoneNumberId: "phone-1",
        displayNumber: "2348000000099",
        verifiedName: "Acme Ltd",
      },
    ]);
    expect(calls).toHaveLength(3);
    expect(
      calls.every((c) => c.auth === "Bearer token-1"),
    ).toBe(true);
    // The token never appears in a URL.
    expect(calls.every((c) => !c.url.includes("token-1"))).toBe(true);
    expect(calls[0].url).toContain(
      "https://graph.facebook.com/v27.0/me/businesses",
    );
  });

  it("skips businesses whose WABA listing fails", async () => {
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const value = String(url);
      if (value.includes("/me/businesses")) {
        return new Response(
          JSON.stringify({ data: [{ id: "biz-1", name: "Acme" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: { message: "nope" } }), {
        status: 403,
      });
    }) as unknown as typeof fetch;
    const assets = await listWhatsAppSignupAssets({
      config: CONFIG,
      accessToken: "t",
      fetchImpl,
    });
    expect(assets).toEqual([]);
  });

  it("throws when the businesses call fails", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "Expired token" } }),
          { status: 401 },
        ),
    ) as unknown as typeof fetch;
    await expect(
      listWhatsAppSignupAssets({
        config: CONFIG,
        accessToken: "t",
        fetchImpl,
      }),
    ).rejects.toThrow(/Expired token/);
  });
});
