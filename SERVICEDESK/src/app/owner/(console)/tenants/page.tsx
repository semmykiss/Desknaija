import { requireOwnerPage } from "@/lib/owner-page";
import { listPlatformTenants } from "@/lib/services/platform";
import { rootDomainFromEnv } from "@/lib/platform-engine";
import { OwnerTenants } from "@/components/owner/owner-tenants";

export const dynamic = "force-dynamic";

export default async function OwnerTenantsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  await requireOwnerPage();
  const [{ new: openNew }, tenants, rootDomain] = await Promise.all([
    searchParams,
    listPlatformTenants(),
    Promise.resolve(rootDomainFromEnv()),
  ]);
  const protocol =
    rootDomain.endsWith(".localhost") || rootDomain === "localhost"
      ? "http"
      : "https";
  return (
    <OwnerTenants
      tenants={tenants}
      rootDomain={rootDomain}
      initialOpen={openNew === "1"}
      protocol={protocol}
    />
  );
}
