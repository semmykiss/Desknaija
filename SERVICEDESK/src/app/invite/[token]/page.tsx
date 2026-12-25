import Link from "next/link";
import { db } from "@/lib/db";
import { inviteTokens, tenants } from "@/lib/db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InviteAcceptForm } from "@/components/invite-accept-form";

export const dynamic = "force-dynamic";

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [row] = await db
    .select({ invite: inviteTokens, tenantName: tenants.name })
    .from(inviteTokens)
    .leftJoin(tenants, eq(inviteTokens.tenantId, tenants.id))
    .where(
      and(
        eq(inviteTokens.token, token),
        isNull(inviteTokens.acceptedAt),
        gt(inviteTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
            D
          </div>
          <span className="text-xl font-bold">DeskNaija</span>
        </Link>
        <Card>
          {!row ? (
            <>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">Invitation not valid</CardTitle>
                <CardDescription>
                  This invitation link is invalid, has already been used, or has
                  expired.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-center">
                <Link
                  href="/login"
                  className="text-sm font-medium text-primary hover:underline"
                >
                  Go to sign in
                </Link>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">You&apos;re invited</CardTitle>
                <CardDescription>
                  Join <strong>{row.tenantName ?? "the workspace"}</strong> as{" "}
                  {row.invite.role === "admin" ? "an admin" : "a support agent"}
                  . Set your name and password to get started.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <InviteAcceptForm
                  token={token}
                  defaultName={row.invite.name ?? ""}
                  email={row.invite.email}
                />
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </main>
  );
}
