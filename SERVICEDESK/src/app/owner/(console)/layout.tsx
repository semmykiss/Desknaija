import { requireOwnerPage } from "@/lib/owner-page";
import { rootDomainFromEnv } from "@/lib/platform-engine";
import { OwnerShell } from "@/components/owner/owner-shell";

export const dynamic = "force-dynamic";

export default async function OwnerConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const owner = await requireOwnerPage();
  return (
    <OwnerShell
      owner={{ id: owner.id, name: owner.name, email: owner.email }}
      rootDomain={rootDomainFromEnv()}
    >
      {children}
    </OwnerShell>
  );
}
