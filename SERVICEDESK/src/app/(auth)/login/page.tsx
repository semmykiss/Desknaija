import { totpMfaEnabled } from "@/lib/auth/options";
import { entraIdEnabled } from "@/lib/auth/entra";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  return (
    <LoginForm mfaEnabled={totpMfaEnabled()} entraEnabled={entraIdEnabled()} />
  );
}
