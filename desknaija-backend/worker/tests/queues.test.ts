import { describe, expect, it } from "vitest";
import {
  deadLetterJobId,
  redisOptionsFromUrl,
  retryJobOptions,
  WHATSAPP_QUEUES,
  WHATSAPP_RETRY,
} from "../src/queues.js";

describe("WhatsApp queue configuration", () => {
  it("defines separate FIFO-safe queues plus a dead-letter queue", () => {
    expect(WHATSAPP_QUEUES).toEqual({
      inbound: "whatsapp-inbound",
      outbound: "whatsapp-outbound",
      media: "whatsapp-media",
      templates: "whatsapp-templates",
      maintenance: "whatsapp-maintenance",
      deadLetter: "whatsapp-dlq",
    });
  });

  it("retries with bounded exponential backoff and dedupes by job id", () => {
    const plain = retryJobOptions();
    expect(plain.attempts).toBe(WHATSAPP_RETRY.attempts);
    expect(plain.backoff).toEqual({
      type: "exponential",
      delay: WHATSAPP_RETRY.backoffDelayMs,
    });
    expect(plain.removeOnComplete).toEqual({ age: 3_600, count: 1_000 });
    expect(plain.removeOnFail).toBe(false);
    expect(plain.jobId).toBeUndefined();

    expect(retryJobOptions("wa-msg-123").jobId).toBe("wa-msg-123");
  });

  it("creates valid, unique dead-letter job ids", () => {
    const id = deadLetterJobId("whatsapp-inbound", "job:with:colons/and spaces");
    expect(id).toMatch(/^dlq-whatsapp-inbound-[A-Za-z0-9_-]+$/);
    expect(id).not.toContain(":");
    expect(deadLetterJobId("q", "x".repeat(300)).length).toBeLessThanOrEqual(120);
  });

  it("parses Redis URLs for BullMQ including auth, db and TLS", () => {
    expect(redisOptionsFromUrl("redis://127.0.0.1:6379")).toEqual({
      host: "127.0.0.1",
      port: 6379,
      maxRetriesPerRequest: null,
    });
    expect(
      redisOptionsFromUrl("rediss://worker:p%40ss@redis.example.ng:6380/2"),
    ).toEqual({
      host: "redis.example.ng",
      port: 6380,
      maxRetriesPerRequest: null,
      username: "worker",
      password: "p@ss",
      db: 2,
      tls: {},
    });
    expect(() => redisOptionsFromUrl("http://127.0.0.1:6379")).toThrow(
      /REDIS_URL/,
    );
    expect(() => redisOptionsFromUrl("redis://127.0.0.1:6379/not-a-db")).toThrow(
      /database index/,
    );
  });
});
