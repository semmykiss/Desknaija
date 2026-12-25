import { handleScimRequest } from "@/lib/scim/http";
import {
  deleteScimUser,
  getScimUser,
  patchScimUser,
  replaceScimUser,
} from "@/lib/services/scim";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return handleScimRequest(req, async (ctx) => ({
    status: 200,
    body: await getScimUser(ctx.token, id, ctx.baseUrl),
  }));
}

export async function PUT(req: Request, { params }: Params) {
  const { id } = await params;
  return handleScimRequest(req, async (ctx) => ({
    status: 200,
    body: await replaceScimUser(ctx.token, id, ctx.json, ctx.baseUrl),
  }));
}

export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  return handleScimRequest(req, async (ctx) => ({
    status: 200,
    body: await patchScimUser(ctx.token, id, ctx.json, ctx.baseUrl),
  }));
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  return handleScimRequest(req, async (ctx) => {
    await deleteScimUser(ctx.token, id);
    return { status: 204 };
  });
}
