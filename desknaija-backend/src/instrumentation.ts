/**
 * Server startup hook (Next.js instrumentation).
 *
 * Keeps this file runtime-agnostic: `process.env.NEXT_RUNTIME` is inlined by
 * the bundler, so the Edge bundle drops the node-only poller import entirely.
 * See `instrumentation-node.ts` for the email poller itself.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startEmailPoller } = await import("./instrumentation-node");
    startEmailPoller();
  }
}
