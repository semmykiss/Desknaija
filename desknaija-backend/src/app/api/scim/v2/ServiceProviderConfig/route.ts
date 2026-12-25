import { handleScimRequest } from "@/lib/scim/http";
import {
  SCIM_MAX_PAGE_SIZE,
  SCIM_SCHEMAS,
  scimMeta,
} from "@/lib/scim/protocol";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handleScimRequest(req, async (ctx) => ({
    status: 200,
    body: {
      schemas: [SCIM_SCHEMAS.serviceProviderConfig],
      documentationUri: "https://desknaija.example/docs/phase-2-channels",
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: SCIM_MAX_PAGE_SIZE },
      changePassword: { supported: false },
      sort: { supported: true },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: "oauthbearer",
          name: "OAuth Bearer Token",
          description: "SCIM bearer token created under Settings -> SCIM",
          primary: true,
        },
      ],
      meta: scimMeta({
        resourceType: "ServiceProviderConfig",
        id: "service-provider-config",
        location: `${ctx.baseUrl}/ServiceProviderConfig`,
      }),
    },
  }));
}
