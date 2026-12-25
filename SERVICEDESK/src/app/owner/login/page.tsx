import { redirectIfOwnerSignedIn } from "@/lib/owner-page";
import { OwnerLoginForm } from "@/components/owner/owner-login-form";

export const dynamic = "force-dynamic";

export default async function OwnerLoginPage() {
  await redirectIfOwnerSignedIn();
  return <OwnerLoginForm />;
}
