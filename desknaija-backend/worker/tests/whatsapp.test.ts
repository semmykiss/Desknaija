import { describe, expect, it, vi } from "vitest";
import { UnrecoverableError } from "bullmq";
import { readEnv } from "../src/env.js";
import { WHATSAPP_QUEUES, WHATSAPP_RETRY } from "../src/queues.js";
import {
  AppProcessorError,
  callAppProcessor,
  callRetentionSweep,
  createOutboxSweeper,
  createRetentionSweeper,
  createWhatsAppHandlers,
  dispatchOutboxOnce,
  type OutboxSource,
} from "../src/whatsapp.js";

function fakeQueues() {
  const inboundAdd = vi.fn(async () => ({}));
  const outboundAdd = vi.fn(async () => ({}));
  const mediaAdd = vi.fn(async () => ({}));
  const dlqAdd = vi.fn(async () => ({}));
  return {
    queues: {
      inbound: { add: inboundAdd },
      outbound: { add: outboundAdd },
      media: { add: mediaAdd },
      deadLetter: { add: dlqAdd },
    },
    inboundAdd,
    outboundAdd,
    mediaAdd,
    dlqAdd,
  };
}

describe("dispatchOutboxOnce", () => {
  it("enqueues pending webhook events and queued outbound messages with stable job ids", async () => {
    const source = {
      pendingWebhookEvents: vi.fn(async () => [{ id: "evt-1", attempts: 0 }]),
      queuedOutboundMessages: vi.fn(async () => [{ id: "msg-1", attempts: 0 }]),
      pendingMediaJobs: vi.fn(async () => [{ id: "job-1", attempts: 0 }]),
    };
    const { queues, inboundAdd, outboundAdd, mediaAdd } = fakeQueues();
    const counts = await dispatchOutboxOnce(source, queues as never);

    expect(counts).toEqual({ inbound: 1, outbound: 1, media: 1 });
    expect(mediaAdd).toHaveBeenCalledWith(
      "process-media",
      { jobId: "job-1" },
      expect.objectContaining({
        jobId: "media-job-1",
        attempts: WHATSAPP_RETRY.attempts,
      }),
    );
    expect(inboundAdd).toHaveBeenCalledWith(
      "process-webhook",
      { eventId: "evt-1" },
      expect.objectContaining({
        jobId: "inbound-evt-1",
        attempts: WHATSAPP_RETRY.attempts,
        removeOnFail: false,
      }),
    );
    expect(outboundAdd).toHaveBeenCalledWith(
      "process-outbound",
      { messageId: "msg-1" },
      expect.objectContaining({
        jobId: "outbound-msg-1",
        attempts: WHATSAPP_RETRY.attempts,
        removeOnFail: false,
      }),
    );
  });

  it("does nothing when the outbox is empty", async () => {
    const source = {
      pendingWebhookEvents: vi.fn(async () => []),
      queuedOutboundMessages: vi.fn(async () => []),
      pendingMediaJobs: vi.fn(async () => []),
    };
    const { queues, inboundAdd, outboundAdd, mediaAdd } = fakeQueues();
    expect(await dispatchOutboxOnce(source, queues as never)).toEqual({
      inbound: 0,
      outbound: 0,
      media: 0,
    });
    expect(mediaAdd).not.toHaveBeenCalled();
    expect(inboundAdd).not.toHaveBeenCalled();
    expect(outboundAdd).not.toHaveBeenCalled();
  });
});

describe("createOutboxSweeper", () => {
  it("prevents overlapping sweeps and logs errors without throwing", async () => {
    let resolvePending!: (value: Array<{ id: string; attempts: number }>) => void;
    const pendingPromise = new Promise<Array<{ id: string; attempts: number }>>(
      (resolve) => {
        resolvePending = resolve;
      },
    );
    const source = {
      pendingWebhookEvents: vi
        .fn<OutboxSource["pendingWebhookEvents"]>()
        .mockReturnValueOnce(pendingPromise)
        .mockRejectedValueOnce(new Error("db down")),
      queuedOutboundMessages: vi.fn(async () => []),
      pendingMediaJobs: vi.fn(async () => []),
    };
    const { queues } = fakeQueues();
    const logger = vi.fn();
    const sweeper = createOutboxSweeper({
      source,
      queues: queues as never,
      intervalMs: 1000,
      logger,
    });

    const first = sweeper.sweep();
    // A second sweep while the first is in flight is skipped.
    expect(await sweeper.sweep()).toBeNull();
    resolvePending([{ id: "evt-1", attempts: 0 }]);
    expect(await first).toEqual({ inbound: 1, outbound: 0, media: 0 });

    expect(await sweeper.sweep()).toBeNull();
    expect(logger).toHaveBeenCalledWith(
      "error",
      "whatsapp outbox sweep failed",
      expect.objectContaining({ error: "db down" }),
    );
  });
});

describe("WhatsApp job handlers", () => {
  function setup(
    callApp: (
      kind: "webhook" | "outbound" | "media",
      id: string,
    ) => Promise<unknown>,
  ) {
    const { queues, dlqAdd } = fakeQueues();
    const source = {
      markWebhookFailed: vi.fn(async () => undefined),
      markOutboundFailed: vi.fn(async () => undefined),
      markMediaFailed: vi.fn(async () => undefined),
    };
    const logger = vi.fn();
    const handlers = createWhatsAppHandlers({
      source,
      queues: queues as never,
      callApp,
      logger,
    });
    return { handlers, source, dlqAdd, logger, queues };
  }

  const job = (data: Record<string, unknown>, id = "job-1") =>
    ({ id, name: "process", data, attemptsMade: 1 }) as never;

  it("calls the app processor with the right id", async () => {
    const callApp = vi.fn(async () => ({ ok: true }));
    const { handlers } = setup(callApp);
    await handlers.processInbound(job({ eventId: "evt-1" }));
    await handlers.processOutbound(job({ messageId: "msg-1" }));
    await handlers.processMedia(job({ jobId: "media-1" }));
    expect(callApp).toHaveBeenNthCalledWith(1, "webhook", "evt-1");
    expect(callApp).toHaveBeenNthCalledWith(2, "outbound", "msg-1");
    expect(callApp).toHaveBeenNthCalledWith(3, "media", "media-1");
  });

  it("fails fast on malformed jobs and non-retryable app errors", async () => {
    const callApp = vi.fn(async () => {
      throw new AppProcessorError(404, "App processor failed with 404: not found");
    });
    const { handlers } = setup(callApp);
    await expect(handlers.processInbound(job({}))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    await expect(
      handlers.processInbound(job({ eventId: "evt-missing" })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(callApp).toHaveBeenCalledTimes(1);
  });

  it("allows BullMQ to retry transient app and network errors", async () => {
    const transient = vi.fn(async () => {
      throw new AppProcessorError(502, "App processor failed with 502: upstream");
    });
    const first = setup(transient);
    await expect(
      first.handlers.processOutbound(job({ messageId: "msg-1" })),
    ).rejects.toBeInstanceOf(AppProcessorError);

    const network = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const second = setup(network);
    await expect(
      second.handlers.processInbound(job({ eventId: "evt-1" })),
    ).rejects.toThrow("fetch failed");
  });

  it("records terminal failures on the source row and copies the job to the DLQ", async () => {
    const { handlers, source, dlqAdd } = setup(async () => undefined);
    const error = new Error("Meta send failed after retries");

    await handlers.onFinalFailure(
      WHATSAPP_QUEUES.inbound,
      job({ eventId: "evt-9" }, "job-9"),
      error,
    );
    expect(source.markWebhookFailed).toHaveBeenCalledWith(
      "evt-9",
      "Meta send failed after retries",
    );
    expect(source.markOutboundFailed).not.toHaveBeenCalled();
    expect(dlqAdd).toHaveBeenCalledWith(
      "dead-letter",
      expect.objectContaining({
        sourceQueue: WHATSAPP_QUEUES.inbound,
        sourceJobId: "job-9",
        data: { eventId: "evt-9" },
        error: "Meta send failed after retries",
      }),
      expect.objectContaining({
        jobId: "dlq-whatsapp-inbound-job-9",
        removeOnFail: false,
      }),
    );

    await handlers.onFinalFailure(
      WHATSAPP_QUEUES.outbound,
      job({ messageId: "msg-9" }, "job-10"),
      error,
    );
    expect(source.markOutboundFailed).toHaveBeenCalledWith(
      "msg-9",
      "Meta send failed after retries",
    );

    await handlers.onFinalFailure(
      WHATSAPP_QUEUES.media,
      job({ jobId: "media-9" }, "job-11"),
      error,
    );
    expect(source.markMediaFailed).toHaveBeenCalledWith(
      "media-9",
      "Meta send failed after retries",
    );
  });

  it("never throws from the terminal failure handler when DLQ or DB writes fail", async () => {
    const { queues, dlqAdd } = fakeQueues();
    dlqAdd.mockRejectedValueOnce(new Error("redis down"));
    const source = {
      markWebhookFailed: vi.fn(async () => {
        throw new Error("db down");
      }),
      markOutboundFailed: vi.fn(async () => undefined),
      markMediaFailed: vi.fn(async () => undefined),
    };
    const logger = vi.fn();
    const handlers = createWhatsAppHandlers({
      source,
      queues: queues as never,
      callApp: vi.fn(async () => null),
      logger,
    });
    await expect(
      handlers.onFinalFailure(
        WHATSAPP_QUEUES.inbound,
        job({ eventId: "evt-1" }),
        new Error("boom"),
      ),
    ).resolves.toBeUndefined();
    expect(logger).toHaveBeenCalled();
  });
});

describe("callAppProcessor", () => {
  it("posts the id with the worker bearer secret and parses the JSON response", async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ ok: true, status: "sent" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const result = await callAppProcessor({
      baseUrl: "http://127.0.0.1:4100/",
      internalSecret: "worker-secret-123456",
      kind: "outbound",
      id: "msg-1",
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, status: "sent" });
    expect(captured!.url).toBe(
      "http://127.0.0.1:4100/api/internal/whatsapp/outbound",
    );
    expect(captured!.init?.method).toBe("POST");
    const headers = captured!.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer worker-secret-123456");
    expect(JSON.parse(String(captured!.init?.body))).toEqual({
      messageId: "msg-1",
    });
  });

  it("maps non-2xx responses to AppProcessorError with the app error message", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: "Invalid WhatsApp outbound message id" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await expect(
      callAppProcessor({
        baseUrl: "http://127.0.0.1:4100",
        internalSecret: "worker-secret-123456",
        kind: "webhook",
        id: "evt-1",
        fetchImpl,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Invalid WhatsApp outbound message id"),
    });
  });
});

describe("worker outbox interval env", () => {
  const base = {
    DATABASE_URL: "postgres://postgres:postgres@127.0.0.1:5432/desknaija",
    REDIS_URL: "redis://127.0.0.1:6379",
    APP_INTERNAL_URL: "http://127.0.0.1:4100",
    WORKER_INTERNAL_SECRET: "a-strong-internal-secret",
  };

  it("defaults to 2s and accepts a bounded override", () => {
    expect(readEnv(base).outboxIntervalMs).toBe(2000);
    expect(
      readEnv({ ...base, WHATSAPP_OUTBOX_INTERVAL_MS: "500" })
        .outboxIntervalMs,
    ).toBe(500);
  });

  it("rejects invalid intervals", () => {
    expect(() =>
      readEnv({ ...base, WHATSAPP_OUTBOX_INTERVAL_MS: "10" }),
    ).toThrow(/WHATSAPP_OUTBOX_INTERVAL_MS/);
    expect(() =>
      readEnv({ ...base, WHATSAPP_OUTBOX_INTERVAL_MS: "abc" }),
    ).toThrow(/WHATSAPP_OUTBOX_INTERVAL_MS/);
  });
});

describe("retention sweep trigger (Phase 5)", () => {
  const base = {
    baseUrl: "http://127.0.0.1:4100",
    internalSecret: "worker-secret-123456",
  };

  it("POSTs the internal retention endpoint with the bearer secret", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({ dryRun: false, totals: { tickets: 0 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = (await callRetentionSweep({
      ...base,
      fetchImpl,
    })) as { dryRun: boolean };
    expect(result.dryRun).toBe(false);
    expect(calls[0].url).toBe(
      "http://127.0.0.1:4100/api/internal/whatsapp/retention",
    );
    expect(calls[0].init.method).toBe("POST");
    expect(
      (calls[0].init.headers as Record<string, string>).authorization,
    ).toBe("Bearer worker-secret-123456");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      dryRun: false,
    });

    await callRetentionSweep({ ...base, dryRun: true, fetchImpl });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ dryRun: true });
  });

  it("surfaces app errors as AppProcessorError", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "nope" }), { status: 500 }),
    ) as unknown as typeof fetch;
    await expect(
      callRetentionSweep({ ...base, fetchImpl }),
    ).rejects.toMatchObject({
      name: "AppProcessorError",
      status: 500,
    });
  });

  it("sweeper runs once per interval and never overlaps", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchMock = vi.fn(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const sweeper = createRetentionSweeper({
      ...base,
      intervalMs: 10,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    sweeper.start();
    await sweeper.sweep();
    await sweeper.sweep();
    await new Promise((resolve) => setTimeout(resolve, 60));
    sweeper.stop();
    expect(maxInFlight).toBe(1);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
