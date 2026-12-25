/**
 * Phase 1f — TOTP implementation (RFC 4226/6238), pure unit tests.
 */
import { describe, expect, it } from "vitest";
import { base32Encode, base32Decode, generateTotpSecret, otpauthUri, totpCode, verifyTotp } from "@/lib/auth/totp";

describe("base32", () => {
  it("round-trips buffers", () => {
    for (const input of ["", "a", "ab", "hello world", "12345678901234567890"]) {
      expect(base32Decode(base32Encode(Buffer.from(input))).toString()).toBe(input);
    }
  });

  it("encodes the RFC seed to the well-known value", () => {
    expect(base32Encode(Buffer.from("12345678901234567890"))).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("rejects invalid characters", () => {
    expect(() => base32Decode("not!base32")).toThrow();
  });
});

describe("generateTotpSecret", () => {
  it("produces a 32-char base32 secret and unique values", () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(a).not.toBe(b);
  });
});

describe("totpCode", () => {
  const secret = generateTotpSecret();
  const fixed = new Date("2026-12-18T12:00:00Z");

  it("is deterministic and 6 digits", () => {
    const code = totpCode(secret, fixed);
    expect(code).toMatch(/^\d{6}$/);
    expect(totpCode(secret, fixed)).toBe(code);
  });

  it("matches the RFC 6238 test vector (SHA-1, T=59 → 94287082 → 287082)", () => {
    const rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // base32("12345678901234567890")
    const t59 = new Date(59_000);
    expect(totpCode(rfcSecret, t59)).toBe("287082");
  });

  it("changes across step boundaries", () => {
    const t0 = new Date("2026-12-18T12:00:00Z");
    const t30 = new Date("2026-12-18T12:00:30Z");
    expect(totpCode(secret, t0)).not.toBe(totpCode(secret, t30));
  });
});

describe("verifyTotp", () => {
  const secret = generateTotpSecret();
  const now = new Date("2026-12-18T12:00:10Z");

  it("accepts the current code", () => {
    expect(verifyTotp(secret, totpCode(secret, now), now)).toBe(true);
  });

  it("accepts codes from the ±1 step window", () => {
    const prev = new Date(now.getTime() - 30_000);
    const next = new Date(now.getTime() + 30_000);
    expect(verifyTotp(secret, totpCode(secret, prev), now)).toBe(true);
    expect(verifyTotp(secret, totpCode(secret, next), now)).toBe(true);
  });

  it("rejects wrong, malformed or missing codes", () => {
    expect(verifyTotp(secret, "000000", now)).toBe(false);
    expect(verifyTotp(secret, "", now)).toBe(false);
    expect(verifyTotp(secret, "abcdef", now)).toBe(false);
    expect(verifyTotp(null, "123456", now)).toBe(false);
    expect(verifyTotp(undefined, "123456", now)).toBe(false);
  });

  it("rejects codes outside the window", () => {
    const old = new Date(now.getTime() - 120_000);
    expect(verifyTotp(secret, totpCode(secret, old), now)).toBe(false);
  });

  it("does not accept a code from a different secret", () => {
    const other = generateTotpSecret();
    // Different secrets could coincidentally match; use several samples to be sure.
    let anyMatch = false;
    for (let i = 0; i < 5; i++) {
      if (verifyTotp(other, totpCode(secret, new Date(now.getTime() + i * 30_000)), now)) anyMatch = true;
    }
    expect(anyMatch).toBe(false);
  });
});

describe("otpauthUri", () => {
  it("builds a standard otpauth URI", () => {
    const uri = otpauthUri("SECRETBASE32", "user@example.com");
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("secret=SECRETBASE32");
    expect(uri).toContain("issuer=DeskNaija");
    expect(uri).toContain("user%40example.com");
  });
});
