/**
 * Internal worker -> app authentication.
 *
 * The worker never holds a staff session; it authenticates to these internal
 * endpoints with `WORKER_INTERNAL_SECRET` in a bearer header. Compared in
 * constant time and fail-closed when the secret is unset/too short.
 */
import { safeEqual } from "@/lib/crypto/secrets";
import { ServiceError } from "@/lib/services/errors";

export function requireWorkerAuth(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): void {
  const secret = env.WORKER_INTERNAL_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new ServiceError(503, "Worker internal secret is not configured");
  }
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  if (!token || !safeEqual(token, secret)) {
    throw new ServiceError(401, "Unauthorized");
  }
}
