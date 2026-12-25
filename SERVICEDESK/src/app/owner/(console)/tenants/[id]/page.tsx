import { notFound } from "next/navigation";
import { requireOwnerPage } from "@/lib/owner-page";
import { getPlatformTenant } from "@/lib/services/platform";
import { rootDomainFromEnv } from "@/lib/platform-engine";
import { OwnerTenantDetail } from "@/components/owner/owner-tenant-detail";

export const dynamic = "force-dynamic";

export default async function OwnerTenantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  await requireOwnerPage();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const tenant = await getPlatformTenant(id);
  if (!tenant) notFound();
  const rootDomain = rootDomainFromEnv();
  const protocol =
    rootDomain.endsWith(".localhost") || rootDomain === "localhost"
      ? "http"
      : "https";
  return (
    <OwnerTenantDetail
      tenant={tenant}
      rootDomain={rootDomain}
      protocol={protocol}
      justCreated={query.created === "1"}
    />
  );
}
