import { requireOwnerPage } from "@/lib/owner-page";
import { listPlatformOwners } from "@/lib/services/platform";
import { OwnerOwners } from "@/components/owner/owner-owners";

export const dynamic = "force-dynamic";

export default async function OwnerOwnersPage() {
  const current = await requireOwnerPage();
  const owners = await listPlatformOwners();
  return <OwnerOwners owners={owners} currentOwnerId={current.id} />;
}
