import { handleScimRequest } from "@/lib/scim/http";
import { SCIM_SCHEMAS, scimListResponse, scimMeta } from "@/lib/scim/protocol";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handleScimRequest(req, async (ctx) => {
    const resources = [
      {
        schemas: [SCIM_SCHEMAS.resourceType],
        id: "User",
        name: "User",
        endpoint: "/Users",
        description: "DeskNaija workspace members",
        schema: SCIM_SCHEMAS.user,
        schemaExtensions: [],
        meta: scimMeta({
          resourceType: "ResourceType",
          id: "User",
          location: `${ctx.baseUrl}/ResourceTypes/User`,
        }),
      },
      {
        schemas: [SCIM_SCHEMAS.resourceType],
        id: "Group",
        name: "Group",
        endpoint: "/Groups",
        description: "DeskNaija support groups",
        schema: SCIM_SCHEMAS.group,
        schemaExtensions: [],
        meta: scimMeta({
          resourceType: "ResourceType",
          id: "Group",
          location: `${ctx.baseUrl}/ResourceTypes/Group`,
        }),
      },
    ];
    return {
      status: 200,
      body: scimListResponse(resources, resources.length, 1),
    };
  });
}
