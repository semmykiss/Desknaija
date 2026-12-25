import type { Metadata } from "next";
import { ensureOwnerConsole } from "@/lib/owner-page";

export const metadata: Metadata = {
  title: "DeskNaija - Platform Console",
  description:
    "Operator console for provisioning workspaces, plans and licenses.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function OwnerRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Deployment-level kill switch: the console 404s unless FEATURE_PLATFORM_CONSOLE=1.
  ensureOwnerConsole();
  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {children}
    </div>
  );
}
