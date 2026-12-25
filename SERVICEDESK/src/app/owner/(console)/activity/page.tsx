import { requireOwnerPage } from "@/lib/owner-page";
import { listPlatformAudit } from "@/lib/services/platform";
import { OwnerActivity } from "@/components/owner/owner-activity";

export const dynamic = "force-dynamic";

export default async function OwnerActivityPage() {
  await requireOwnerPage();
  const audit = await listPlatformAudit(200);
  return <OwnerActivity audit={audit} />;
}
