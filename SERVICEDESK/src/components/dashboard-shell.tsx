"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { Topbar } from "@/components/topbar";
import { IncomingCallRinger } from "@/components/incoming-call-ringer";
import {
  StatusCatalogueProvider,
  type StatusOption,
} from "@/components/status-catalogue";
import type { Terminology } from "@/lib/terminology";

export function DashboardShell({
  userId,
  role,
  name,
  displayName = null,
  avatarUrl = null,
  profileColor = null,
  email,
  permissions,
  canMonitor = false,
  terminology,
  statuses = [],
  brandLogoUrl = null,
  children,
}: {
  userId: string;
  role: string;
  name: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  profileColor?: string | null;
  email: string;
  permissions: string[];
  canMonitor?: boolean;
  terminology?: Terminology;
  statuses?: StatusOption[];
  brandLogoUrl?: string | null;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  // Auto-collapse the sidebar to the icon rail on every dashboard interface,
  // including Home, so the workspace gets the full width. The user can still
  // expand it manually with the sidebar toggle.
  useEffect(() => {
    setCollapsed(true);
  }, [pathname]);

  // Lock body scroll + close on Escape while mobile drawer is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [mobileOpen]);

  function toggleCollapse() {
    setCollapsed((prev) => !prev);
  }

  return (
    <StatusCatalogueProvider statuses={statuses}>
      <div className="flex min-h-dvh w-full min-w-0 max-w-full bg-[hsl(var(--bg))]">
        <AppSidebar
          role={role}
          name={name}
          displayName={displayName}
          avatarUrl={avatarUrl}
          profileColor={profileColor}
          email={email}
          permissions={permissions}
          canMonitor={canMonitor}
          terminology={terminology}
          brandLogoUrl={brandLogoUrl}
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapse}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            name={name}
            displayName={displayName}
            avatarUrl={avatarUrl}
            profileColor={profileColor}
            role={role}
            email={email}
            permissions={permissions}
            onMenuClick={() => setMobileOpen(true)}
            sidebarCollapsed={collapsed}
            onToggleSidebar={toggleCollapse}
          />
          <main className="mx-auto w-full min-w-0 max-w-[1920px] flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-7 xl:px-10">
            {children}
          </main>
        </div>
        {permissions.includes("chat.view") && (
          <IncomingCallRinger userId={userId} />
        )}
      </div>
    </StatusCatalogueProvider>
  );
}
