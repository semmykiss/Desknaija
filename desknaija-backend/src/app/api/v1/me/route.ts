import { handlePublicApiRequest } from "@/lib/api/http";
import { serializeApiKey } from "@/lib/services/api-keys";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/me
 * Identifies the caller's API key, owner and the effective permissions for
 * this key (key scopes intersected with the owner's live RBAC rights).
 */
export async function GET(req: Request) {
  return handlePublicApiRequest(req, async (ctx) => ({
    status: 200,
    body: {
      data: {
        key: serializeApiKey(ctx.key),
        owner: {
          id: ctx.actor.userId,
          name: ctx.actor.name,
          email: ctx.actor.email,
        },
        tenantId: ctx.actor.tenantId,
        effectivePermissions: [...ctx.actor.permissions].sort(),
      },
    },
  }));
}
