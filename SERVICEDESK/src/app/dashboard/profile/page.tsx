import { redirect } from "next/navigation";
import {
  User,
} from "@phosphor-icons/react/ssr";
import { canEnterDashboard, requireActor } from "@/lib/authz/actor";
import { PageHeader } from "@/components/page-header";
import { ProfileEditor } from "@/components/profile-editor";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const actor = await requireActor();
  if (!canEnterDashboard(actor)) redirect("/portal");

  return (
    <div className="space-y-6">
      <PageHeader
        title="My profile"
        subtitle="Customise your photo, personal details, accent colour, availability and security."
        icon={<User className="h-5 w-5" />}
      />
      <ProfileEditor />
    </div>
  );
}
