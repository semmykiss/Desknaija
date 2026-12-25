import { handleScimRequest } from "@/lib/scim/http";
import { parseScimPagination, parseScimSort } from "@/lib/scim/protocol";
import { createScimUser, listScimUsers } from "@/lib/services/scim";
import { ServiceError } from "@/lib/services/errors";

export const dynamic = "force-dynamic";

const SORT_ATTRS = [
  "id",
  "userName",
  "displayName",
  "title",
  "active",
  "externalId",
];

export async function GET(req: Request) {
  return handleScimRequest(req, async (ctx) => {
    const params = ctx.url.searchParams;
    const pagination = parseScimPagination(params);
    if (!pagination)
      throw new ServiceError(
        400,
        "Invalid startIndex or count",
        "invalidValue",
      );
    const sort = parseScimSort(params, SORT_ATTRS);
    if (!sort)
      throw new ServiceError(
        400,
        "Invalid sortBy or sortOrder",
        "invalidValue",
      );
    const body = await listScimUsers(ctx.token, {
      filter: params.get("filter"),
      pagination,
      sortBy: sort.sortBy,
      sortOrder: sort.sortOrder,
      baseUrl: ctx.baseUrl,
    });
    return { status: 200, body };
  });
}

export async function POST(req: Request) {
  return handleScimRequest(req, async (ctx) => {
    const created = await createScimUser(ctx.token, ctx.json, ctx.baseUrl);
    const location = (created as { meta?: { location?: string } }).meta
      ?.location;
    const headers: Record<string, string> = {};
    if (location) headers.Location = location;
    return { status: 201, body: created, headers };
  });
}
