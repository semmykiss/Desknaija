/**
 * Provider app form validation (pure, no DB/network).
 *
 * Owner-console credentials must be validated before encryption; Meta app IDs
 * in particular are numeric and must never be saved with placeholder text.
 */
import { describe, expect, it } from "vitest";
import {
  isProviderAppKey,
  validateProviderAppInput,
} from "@/lib/services/provider-apps";

describe("provider app validation", () => {
  it("accepts only known provider keys", () => {
    expect(isProviderAppKey("meta")).toBe(true);
    expect(isProviderAppKey("x")).toBe(true);
    expect(isProviderAppKey("facebook")).toBe(false);
    expect(isProviderAppKey(null)).toBe(false);
  });

  it("validates and trims Meta app credentials", () => {
    const result = validateProviderAppInput("meta", {
      clientId: "  123456789012345  ",
      clientSecret: "  meta-secret  ",
      verifyToken: "  verify-me  ",
      loginConfigId: "  987654321098765  ",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      clientId: "123456789012345",
      clientSecret: "meta-secret",
      verifyToken: "verify-me",
      loginConfigId: "987654321098765",
      clientSecretProvided: true,
      verifyTokenProvided: true,
      loginConfigIdProvided: true,
    });
  });

  it("allows clearing or omitting the Meta login configuration ID", () => {
    const omitted = validateProviderAppInput("meta", {
      clientId: "123456789012345",
      clientSecret: "secret",
    });
    expect(omitted.ok).toBe(true);
    if (!omitted.ok) return;
    expect(omitted.value.loginConfigId).toBeNull();
    expect(omitted.value.loginConfigIdProvided).toBe(false);

    const cleared = validateProviderAppInput("meta", {
      clientId: "123456789012345",
      clientSecret: "secret",
      loginConfigId: "   ",
    });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.value.loginConfigId).toBeNull();
    expect(cleared.value.loginConfigIdProvided).toBe(true);

    expect(
      validateProviderAppInput("meta", {
        clientId: "123456789012345",
        clientSecret: "secret",
        loginConfigId: "not-a-config-id",
      }),
    ).toEqual({
      ok: false,
      error:
        "Meta login configuration ID must be the numeric ID from Facebook Login for Business > Configurations.",
    });
  });

  it("rejects non-numeric Meta app IDs and non-string fields", () => {
    expect(
      validateProviderAppInput("meta", {
        clientId: "live-test-meta-app",
        clientSecret: "secret",
      }),
    ).toEqual({
      ok: false,
      error:
        "Meta App ID must be the numeric App ID from Meta app settings (Settings > Basic).",
    });
    expect(
      validateProviderAppInput("meta", {
        clientId: "123456789012345",
        clientSecret: 123,
      }),
    ).toEqual({ ok: false, error: "Client secret must be text" });
    expect(validateProviderAppInput("meta", null)).toEqual({
      ok: false,
      error: "Invalid input",
    });
  });

  it("returns blank secrets as null so updates can preserve the saved value", () => {
    const result = validateProviderAppInput("meta", {
      clientId: "123456789012345",
      clientSecret: "   ",
      verifyToken: "",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.clientSecret).toBeNull();
    expect(result.value.clientSecretProvided).toBe(false);
    expect(result.value.verifyToken).toBeNull();
    expect(result.value.verifyTokenProvided).toBe(false);
    expect(result.value.loginConfigId).toBeNull();
    expect(result.value.loginConfigIdProvided).toBe(false);
  });

  it("validates X client credentials and ignores a stray verify token", () => {
    const valid = validateProviderAppInput("x", {
      clientId: "  x-client-id  ",
      clientSecret: "x-secret",
      verifyToken: "ignored",
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.value).toMatchObject({
      clientId: "x-client-id",
      clientSecret: "x-secret",
      verifyToken: null,
      verifyTokenProvided: false,
      loginConfigId: null,
      loginConfigIdProvided: false,
    });

    expect(
      validateProviderAppInput("x", { clientId: "bad id", clientSecret: "s" }),
    ).toEqual({ ok: false, error: "Client ID cannot contain spaces" });
    expect(validateProviderAppInput("x", { clientId: "", clientSecret: "s" })).toEqual({
      ok: false,
      error: "Client ID is required",
    });
  });
});
