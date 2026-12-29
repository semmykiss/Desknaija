/**
 * Social OAuth engine unit tests (no DB, no network).
 *
 * Provider exchanges, token refresh and subscription registration run against
 * an injected fetch so the Zoho Social-style connection flow is verified
 * without live Meta or X apps.
 */
import { describe, expect, it } from "vitest";
import {
  buildMetaAuthorizationUrl,
  buildXAuthorizationUrl,
  createPkcePair,
  exchangeMetaAuthorizationCode,
  exchangeXAuthorizationCode,
  getMetaOAuthConfig,
  getXOAuthConfig,
  metaOAuthConfigured,
  refreshXAccessToken,
  socialOAuthRedirectUrl,
  socialWebhookUrl,
  subscribeMetaPage,
  subscribeXAccount,
  xOAuthConfigured,
  type FetchLike,
} from "@/lib/channels/social-oauth";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function recordFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetchImpl };
}

const META_ENV = {
  META_APP_ID: "123456789012345",
  META_APP_SECRET: "meta-secret",
  META_VERIFY_TOKEN: "verify-token",
  NEXTAUTH_URL: "https://desk.example/",
};

const X_ENV = {
  X_CLIENT_ID: "x-client",
  X_CLIENT_SECRET: "x-secret",
  X_WEBHOOK_ENV: "prod",
  NEXTAUTH_URL: "https://desk.example",
};

describe("social OAuth configuration", () => {
  it("detects provider app configuration and builds shared callback/webhook URLs", () => {
    const meta = getMetaOAuthConfig(META_ENV);
    expect(meta).toMatchObject({
      appId: "123456789012345",
      appSecret: "meta-secret",
      verifyToken: "verify-token",
      graphVersion: "v27.0",
      graphBaseUrl: "https://graph.facebook.com",
    });
    expect(metaOAuthConfigured(meta)).toBe(true);
    expect(metaOAuthConfigured(getMetaOAuthConfig({}))).toBe(false);
    // Facebook app IDs are numeric; mock/placeholder values must read as unconfigured.
    expect(
      metaOAuthConfigured(getMetaOAuthConfig({ META_APP_ID: "live-test-meta-app", META_APP_SECRET: "s" }))
    ).toBe(false);

    const x = getXOAuthConfig(X_ENV);
    expect(x).toMatchObject({
      clientId: "x-client",
      clientSecret: "x-secret",
      consumerSecret: "x-secret",
      webhookEnv: "prod",
      apiBaseUrl: "https://api.twitter.com",
    });
    expect(xOAuthConfigured(x)).toBe(true);
    expect(xOAuthConfigured(getXOAuthConfig({ X_CLIENT_ID: "only" }))).toBe(false);

    expect(socialOAuthRedirectUrl(META_ENV)).toBe(
      "https://desk.example/api/manage/channels/social/oauth/callback"
    );
    expect(socialOAuthRedirectUrl({ SOCIAL_OAUTH_REDIRECT_URL: "https://x.example/cb" })).toBe(
      "https://x.example/cb"
    );
    expect(socialWebhookUrl("facebook", META_ENV)).toBe("https://desk.example/api/inbound/social/meta");
    expect(socialWebhookUrl("instagram", META_ENV)).toBe("https://desk.example/api/inbound/social/meta");
    expect(socialWebhookUrl("x", X_ENV)).toBe("https://desk.example/api/inbound/social/x");
    expect(socialWebhookUrl("x", { SOCIAL_WEBHOOK_URL: "https://hooks.example/in/" })).toBe(
      "https://hooks.example/in/x"
    );
  });

  it("builds authorization URLs with signed state and PKCE parameters", () => {
    const metaUrl = new URL(
      buildMetaAuthorizationUrl({
        config: getMetaOAuthConfig(META_ENV),
        state: "state-1",
        redirectUri: "https://desk.example/cb",
      })
    );
    expect(`${metaUrl.origin}${metaUrl.pathname}`).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(metaUrl.searchParams.get("client_id")).toBe("123456789012345");
    expect(metaUrl.searchParams.get("state")).toBe("state-1");
    expect(metaUrl.searchParams.get("redirect_uri")).toBe("https://desk.example/cb");
    expect(metaUrl.searchParams.get("config_id")).toBeNull();
    const metaScopes = metaUrl.searchParams.get("scope")?.split(",") ?? [];
    expect(metaScopes).toContain("pages_messaging");
    expect(metaScopes).toContain("instagram_manage_messages");
    expect(metaScopes).toContain("instagram_manage_comments");
    expect(metaScopes).toContain("pages_read_engagement");
    // Scopes the connector does not use should not be requested (fewer app-review requirements).
    expect(metaScopes).not.toContain("business_management");

    const configuredUrl = new URL(
      buildMetaAuthorizationUrl({
        config: getMetaOAuthConfig({ ...META_ENV, META_LOGIN_CONFIG_ID: "987654321098" }),
        state: "state-3",
        redirectUri: "https://desk.example/cb",
      })
    );
    expect(configuredUrl.searchParams.get("config_id")).toBe("987654321098");
    expect(configuredUrl.searchParams.get("scope")).toBeNull();
    expect(configuredUrl.searchParams.get("response_type")).toBe("code");

    const xUrl = new URL(
      buildXAuthorizationUrl({
        config: getXOAuthConfig(X_ENV),
        state: "state-2",
        redirectUri: "https://desk.example/cb",
        codeChallenge: "challenge-2",
      })
    );
    expect(`${xUrl.origin}${xUrl.pathname}`).toBe("https://twitter.com/i/oauth2/authorize");
    expect(xUrl.searchParams.get("client_id")).toBe("x-client");
    expect(xUrl.searchParams.get("code_challenge")).toBe("challenge-2");
    expect(xUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(xUrl.searchParams.get("scope")).toBe("tweet.read users.read dm.read offline.access");

    const pkce = createPkcePair();
    expect(pkce.verifier.length).toBeGreaterThan(40);
    expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createPkcePair().verifier).not.toBe(pkce.verifier);
  });
});

describe("Meta OAuth exchange", () => {
  const config = getMetaOAuthConfig(META_ENV);

  it("exchanges the code for a long-lived token and enumerates Pages and linked Instagram accounts", async () => {
    const { calls, fetchImpl } = recordFetch((url) => {
      if (url.includes("/oauth/access_token") && !url.includes("fb_exchange_token")) {
        return jsonResponse({ access_token: "short-token" });
      }
      if (url.includes("fb_exchange_token")) {
        return jsonResponse({ access_token: "long-token", expires_in: 5184000 });
      }
      if (url.includes("/me/accounts")) {
        if (!url.includes("after=cursor-2")) {
          return jsonResponse({
            data: [
              {
                id: "page-1",
                name: "Desk Naija",
                access_token: "page-token-1",
                instagram_business_account: { id: "ig-1", username: "desknaija" },
              },
            ],
            paging: {
              next: "https://graph.facebook.com/v27.0/me/accounts?after=cursor-2",
            },
          });
        }
        return jsonResponse({
          data: [
            { id: "page-2", name: "Support Page", access_token: "page-token-2" },
            { id: "page-1", name: "Duplicate Page", access_token: "dupe" },
          ],
        });
      }
      return jsonResponse({ error: "unexpected" }, 500);
    });

    const result = await exchangeMetaAuthorizationCode({
      config,
      code: "auth-code",
      redirectUri: "https://desk.example/cb",
      fetchImpl,
    });

    expect(result.accounts).toEqual([
      { key: "facebook:page-1", type: "facebook", accountId: "page-1", name: "Desk Naija", address: "page-1" },
      {
        key: "instagram:ig-1",
        type: "instagram",
        accountId: "ig-1",
        name: "desknaija",
        username: "desknaija",
        address: "ig-1",
        pageId: "page-1",
      },
      {
        key: "facebook:page-2",
        type: "facebook",
        accountId: "page-2",
        name: "Support Page",
        address: "page-2",
      },
    ]);
    expect(result.tokensByKey["facebook:page-1"]).toMatchObject({
      accessToken: "page-token-1",
      accountId: "page-1",
    });
    expect(result.tokensByKey["instagram:ig-1"]).toMatchObject({
      accessToken: "page-token-1",
      accountId: "ig-1",
      pageId: "page-1",
    });
    expect(calls[0].url).toContain("client_id=123456789012345");
    expect(calls[0].url).toContain("code=auth-code");
    expect(calls[1].url).toContain("fb_exchange_token=short-token");
    expect(calls[2].url).toContain("access_token=long-token");
  });

  it("still returns Pages when the long-lived token exchange is rejected", async () => {
    const { calls, fetchImpl } = recordFetch((url) => {
      if (url.includes("/oauth/access_token") && !url.includes("fb_exchange_token")) {
        return jsonResponse({ access_token: "short-token" });
      }
      if (url.includes("fb_exchange_token")) {
        return jsonResponse({ error: { message: "temporary failure" } }, 500);
      }
      return jsonResponse({ data: [{ id: "page-1", name: "Desk Naija", access_token: "page-token" }] });
    });
    const result = await exchangeMetaAuthorizationCode({
      config,
      code: "code",
      redirectUri: "https://desk.example/cb",
      fetchImpl,
    });
    expect(result.accounts).toHaveLength(1);
    expect(result.tokensByKey["facebook:page-1"].accessToken).toBe("page-token");
    expect(calls[2].url).toContain("access_token=short-token");
  });

  it("surfaces provider token errors", async () => {
    const { fetchImpl } = recordFetch(() =>
      jsonResponse({ error: { message: "Invalid verification code" } }, 400)
    );
    await expect(
      exchangeMetaAuthorizationCode({
        config,
        code: "bad",
        redirectUri: "https://desk.example/cb",
        fetchImpl,
      })
    ).rejects.toThrow("Meta OAuth failed: Invalid verification code");
  });

  it("subscribes Pages and Instagram accounts to the right messaging and comment fields", async () => {
    const { calls, fetchImpl } = recordFetch(() => jsonResponse({ success: true }));
    const page = {
      key: "facebook:page-1",
      type: "facebook" as const,
      accountId: "page-1",
      name: "Desk",
      address: "page-1",
    };
    const ig = {
      key: "instagram:ig-1",
      type: "instagram" as const,
      accountId: "ig-1",
      name: "Desk IG",
      address: "ig-1",
      pageId: "page-1",
    };
    await subscribeMetaPage({ config, account: page, accessToken: "tok", fetchImpl });
    await subscribeMetaPage({ config, account: ig, accessToken: "tok", fetchImpl });

    expect(calls[0].url).toBe("https://graph.facebook.com/v27.0/page-1/subscribed_apps");
    expect(calls[0].init?.method).toBe("POST");
    expect(String(calls[0].init?.body)).toContain("messages");
    expect(String(calls[0].init?.body)).toContain("access_token=tok");
    // Instagram messaging and comments are subscribed on the linked Page.
    expect(calls[1].url).toBe("https://graph.facebook.com/v27.0/page-1/subscribed_apps");
    expect(String(calls[1].init?.body)).toContain("comments");
    expect(String(calls[1].init?.body)).toContain("mentions");

    const failing = recordFetch(() => jsonResponse({ error: { message: "no permission" } }, 403));
    await expect(
      subscribeMetaPage({ config, account: page, accessToken: "tok", fetchImpl: failing.fetchImpl })
    ).rejects.toThrow("Meta subscription OAuth failed: no permission");
  });
});

describe("X OAuth exchange", () => {
  const config = getXOAuthConfig(X_ENV);

  it("exchanges a PKCE code, resolves the profile and keeps refresh metadata", async () => {
    const { calls, fetchImpl } = recordFetch((url) => {
      if (url.endsWith("/2/oauth2/token")) {
        return jsonResponse({
          access_token: "x-access",
          refresh_token: "x-refresh",
          expires_in: 7200,
          token_type: "bearer",
          scope: "tweet.read users.read dm.read offline.access",
        });
      }
      if (url.includes("/2/users/me")) {
        return jsonResponse({ data: { id: "x-42", name: "Desk Naija", username: "desknaija" } });
      }
      return jsonResponse({}, 404);
    });

    const result = await exchangeXAuthorizationCode({
      config,
      code: "x-code",
      redirectUri: "https://desk.example/cb",
      codeVerifier: "verifier-1",
      fetchImpl,
    });

    expect(result.accounts).toEqual([
      {
        key: "x:x-42",
        type: "x",
        accountId: "x-42",
        name: "Desk Naija",
        username: "desknaija",
        address: "@desknaija",
      },
    ]);
    const grant = result.tokensByKey["x:x-42"];
    expect(grant).toMatchObject({
      accessToken: "x-access",
      refreshToken: "x-refresh",
      tokenType: "bearer",
      scopes: ["tweet.read", "users.read", "dm.read", "offline.access"],
      accountId: "x-42",
    });
    expect(Date.parse(grant.expiresAt!)).toBeGreaterThan(Date.now() + 7_000_000);

    const tokenBody = String(calls[0].init?.body);
    expect(tokenBody).toContain("grant_type=authorization_code");
    expect(tokenBody).toContain("code_verifier=verifier-1");
    expect(String(calls[0].init?.headers && JSON.stringify(calls[0].init.headers))).toContain("Basic");
    expect(calls[1].url).toBe("https://api.twitter.com/2/users/me?user.fields=username,name");
  });

  it("refreshes expiring X tokens and posts subscription requests when an env is configured", async () => {
    const { calls, fetchImpl } = recordFetch((url) => {
      if (url.endsWith("/2/oauth2/token")) {
        return jsonResponse({ access_token: "fresh", refresh_token: "rotated", expires_in: 3600 });
      }
      return jsonResponse({ ok: true });
    });
    const grant = await refreshXAccessToken({ config, refreshToken: "old-refresh", fetchImpl });
    expect(grant).toMatchObject({ accessToken: "fresh", refreshToken: "rotated" });
    expect(String(calls[0].init?.body)).toContain("grant_type=refresh_token");
    expect(String(calls[0].init?.body)).toContain("refresh_token=old-refresh");

    const sub = await subscribeXAccount({ config, accessToken: "tok", fetchImpl });
    expect(sub).toEqual({ subscribed: true });
    expect(calls[1].url).toBe("https://api.twitter.com/1.1/account_activity/all/prod/subscriptions.json");
    expect(calls[1].init?.method).toBe("POST");

    const unset = await subscribeXAccount({
      config: { ...config, webhookEnv: null },
      accessToken: "tok",
      fetchImpl,
    });
    expect(unset).toEqual({ subscribed: false, skipped: true });
  });
});
