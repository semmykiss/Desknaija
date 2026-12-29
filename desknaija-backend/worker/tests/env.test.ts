import { describe, expect, it } from "vitest";
import { readEnv } from "../src/env.js";

const base = {
  DATABASE_URL: "postgres://postgres:postgres@127.0.0.1:5432/desknaija",
  REDIS_URL: "redis://127.0.0.1:6379",
  APP_INTERNAL_URL: "http://127.0.0.1:4100/some/path",
  WORKER_INTERNAL_SECRET: "a-strong-internal-secret",
  NEXTAUTH_URL: "http://localhost:3000/login",
  WORKER_PORT: "4200",
};

describe("worker env", () => {
  it("parses required values and normalises origins", () => {
    const env = readEnv(base);
    expect(env.databaseUrl).toBe(base.DATABASE_URL);
    expect(env.appInternalUrl).toBe("http://127.0.0.1:4100");
    expect(env.allowedOrigins).toEqual(["http://localhost:3000"]);
    expect(env.host).toBe("127.0.0.1");
    expect(env.port).toBe(4200);
  });

  it("accepts an explicit allowed-origin list and default port", () => {
    const env = readEnv({
      ...base,
      WORKER_PORT: undefined,
      WORKER_ALLOWED_ORIGINS:
        "https://desk.example.ng/somewhere, https://desk.example.ng, http://localhost:3001",
    });
    expect(env.port).toBe(4200);
    expect(env.allowedOrigins).toEqual([
      "https://desk.example.ng",
      "http://localhost:3001",
    ]);
  });

  it("fails clearly when required values are missing", () => {
    expect(() =>
      readEnv({
        WORKER_INTERNAL_SECRET: "a-strong-internal-secret",
      }),
    ).toThrow(
      /DATABASE_URL.*REDIS_URL.*APP_INTERNAL_URL/,
    );
  });

  it("rejects weak secrets, bad urls, bad ports and bad origins", () => {
    expect(() =>
      readEnv({ ...base, WORKER_INTERNAL_SECRET: "short" }),
    ).toThrow(/at least 16/);
    expect(() =>
      readEnv({ ...base, APP_INTERNAL_URL: "not-a-url" }),
    ).toThrow(/APP_INTERNAL_URL/);
    expect(() =>
      readEnv({ ...base, REDIS_URL: "http://127.0.0.1:6379" }),
    ).toThrow(/REDIS_URL/);
    expect(() => readEnv({ ...base, WORKER_PORT: "70000" })).toThrow(
      /WORKER_PORT/,
    );
    expect(() =>
      readEnv({ ...base, WORKER_ALLOWED_ORIGINS: "mailto:test@example.com" }),
    ).toThrow(/Invalid allowed origin/);
  });

  it("defaults the retention sweep interval and validates overrides", () => {
    expect(readEnv(base).retentionIntervalMs).toBe(86_400_000);
    expect(
      readEnv({ ...base, WHATSAPP_RETENTION_INTERVAL_MS: "3600000" })
        .retentionIntervalMs,
    ).toBe(3_600_000);
    expect(() =>
      readEnv({ ...base, WHATSAPP_RETENTION_INTERVAL_MS: "30000" }),
    ).toThrow(/WHATSAPP_RETENTION_INTERVAL_MS/);
    expect(() =>
      readEnv({ ...base, WHATSAPP_RETENTION_INTERVAL_MS: "999999999" }),
    ).toThrow(/WHATSAPP_RETENTION_INTERVAL_MS/);
  });
});
