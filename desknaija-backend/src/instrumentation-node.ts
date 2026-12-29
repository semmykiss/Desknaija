/**
 * Node-only email channel poller, loaded from `instrumentation.ts` so the
 * Edge instrumentation bundle never traces the node-only sync modules.
 *
 * Starts an in-process poller so inbound mail lands in tickets without
 * anyone pressing "Sync" in Settings -> Channels. It syncs every active
 * email connection (Graph app-only, provider OAuth mailboxes and IMAP)
 * through the same `syncAllEmailConnections` the /api/cron/graph endpoint
 * uses, so ingestion, dedupe and threading behave identically.
 *
 * Tuning:
 *  - CHANNEL_POLL_INTERVAL_MS  poll interval in milliseconds
 *  - CHANNEL_POLL_ENABLED      "false" disables the poller entirely
 *
 * Development defaults to a 30s poll. Production only polls when
 * CHANNEL_POLL_INTERVAL_MS is set explicitly, so serverless deployments
 * (which should use a scheduler hitting /api/cron/graph with CRON_SECRET)
 * are unaffected.
 */

const DEFAULT_DEV_INTERVAL_MS = 30_000;

type PollerState = {
  timer?: ReturnType<typeof setInterval>;
  running?: boolean;
};

const globalForPoller = globalThis as unknown as {
  __desknaijaEmailPoller?: PollerState;
};

function pollerState(): PollerState {
  if (!globalForPoller.__desknaijaEmailPoller) {
    globalForPoller.__desknaijaEmailPoller = {};
  }
  return globalForPoller.__desknaijaEmailPoller;
}

async function runEmailSync(): Promise<void> {
  const state = pollerState();
  // Never let a slow provider API stack up overlapping polls.
  if (state.running) return;
  state.running = true;
  try {
    const { syncAllEmailConnections } = await import("@/lib/channels/email-sync");
    const results = await syncAllEmailConnections();
    for (const [connectionId, result] of Object.entries(results)) {
      if ("error" in result) {
        console.error(
          `[email-poll] connection ${connectionId} failed: ${result.error}`,
        );
        continue;
      }
      const { created = 0, replies = 0 } = result;
      if (created + replies > 0) {
        console.log(
          `[email-poll] connection ${connectionId}: created=${created} replies=${replies}`,
        );
      }
    }
  } catch (error) {
    console.error(
      "[email-poll] sync failed:",
      error instanceof Error ? error.message : error,
    );
  } finally {
    state.running = false;
  }
}

export function startEmailPoller(): void {
  if (process.env.CHANNEL_POLL_ENABLED === "false") return;

  const configured = Number(process.env.CHANNEL_POLL_INTERVAL_MS);
  const intervalMs =
    Number.isFinite(configured) && configured > 0
      ? configured
      : process.env.NODE_ENV === "development"
        ? DEFAULT_DEV_INTERVAL_MS
        : 0;
  if (!intervalMs) return;

  const state = pollerState();
  if (state.timer) return; // already running in this process (HMR / re-register)

  state.timer = setInterval(() => void runEmailSync(), intervalMs);
  // Do not keep the process alive just for the poller.
  (state.timer as unknown as { unref?: () => void }).unref?.();
  // First pass immediately so a fresh server picks up mail right away.
  void runEmailSync();
  console.log(
    `[email-poll] inbox sync every ${Math.round(intervalMs / 1000)}s`,
  );
}
