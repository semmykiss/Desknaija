"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";
import {
  ShieldCheck,
  CircleNotch,
} from "@phosphor-icons/react/ssr";

/**
 * TOTP MFA enrollment for the signed-in user.
 * Only rendered when FEATURE_TOTP_MFA is on for the deployment.
 */
export function MfaSecurityCard({
  initialEnabled,
  featureEnabled,
}: {
  initialEnabled: boolean;
  featureEnabled: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(
    null,
  );
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  if (!featureEnabled) return null;

  async function startSetup() {
    setBusy("setup");
    setError("");
    try {
      const res = await api<{ secret: string; uri: string }>(
        "/api/auth/mfa/setup",
        { method: "POST" },
      );
      setSetup(res);
    } catch (e: any) {
      setError(e?.message ?? "Could not start setup");
    } finally {
      setBusy("");
    }
  }

  async function enable() {
    setBusy("enable");
    setError("");
    try {
      await api("/api/auth/mfa/enable", { method: "POST", body: { code } });
      setEnabled(true);
      setSetup(null);
      setCode("");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not enable MFA");
    } finally {
      setBusy("");
    }
  }

  async function disable() {
    if (!confirm("Turn off two-factor authentication?")) return;
    setBusy("disable");
    setError("");
    try {
      await api("/api/auth/mfa/disable", {
        method: "POST",
        body: { password },
      });
      setEnabled(false);
      setPassword("");
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not disable MFA");
    } finally {
      setBusy("");
    }
  }

  return (
    <Card className="lg:col-span-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4" /> Two-factor authentication
        </CardTitle>
        <CardDescription>
          {enabled
            ? "MFA is ON. You will be asked for a 6-digit code from your authenticator app at every sign-in."
            : "Add a second factor: scan the secret into an authenticator app (Authenticator, 1Password, etc.), then confirm with a code."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {error}
          </p>
        )}

        {enabled ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-success">
              Protected with a TOTP authenticator.
            </p>
            <div className="flex max-w-sm items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="mfa-pass">
                  Your password (to turn MFA off)
                </Label>
                <Input
                  id="mfa-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <Button
                variant="outline"
                onClick={disable}
                disabled={busy === "disable" || !password}
              >
                {busy === "disable" && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}{" "}
                Turn off
              </Button>
            </div>
          </div>
        ) : setup ? (
          <div className="space-y-3">
            <div className="max-w-lg space-y-1.5">
              <Label>1. Add this secret to your authenticator app</Label>
              <code className="block break-all rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs">
                {setup.secret}
              </code>
              <p className="text-xs text-muted-foreground">
                Or copy this otpauth URI:{" "}
                <code className="break-all">{setup.uri}</code>
              </p>
            </div>
            <div className="flex max-w-sm items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="mfa-code">2. Enter the 6-digit code</Label>
                <Input
                  id="mfa-code"
                  inputMode="numeric"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="123456"
                />
              </div>
              <Button
                onClick={enable}
                disabled={busy === "enable" || code.length !== 6}
              >
                {busy === "enable" && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}{" "}
                Enable MFA
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSetup(null);
                  setCode("");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button onClick={startSetup} disabled={busy === "setup"}>
            {busy === "setup" && <CircleNotch className="h-4 w-4 animate-spin" />}{" "}
            Set up MFA
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
