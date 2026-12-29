import { requireOwnerPage } from "@/lib/owner-page";
import { listProviderApps } from "@/lib/services/provider-apps";
import { OwnerProviderApps } from "@/components/owner/owner-provider-apps";

export const dynamic = "force-dynamic";

export default async function OwnerProviderAppsPage() {
  await requireOwnerPage();
  const apps = await listProviderApps();
  return <OwnerProviderApps initialApps={apps} />;
}
