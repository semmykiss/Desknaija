"use client";

import { useEffect, useState } from "react";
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
  email,
  permissions,
  terminology,
  statuses = [],
  brandLogoUrl = null,
  children,
}: {
  userId: string;
  role: string;
  name: string;
  email: string;
  permissions: string[];
  terminology?: Terminology;
  statuses?: StatusOption[];
  brandLogoUrl?: string | null;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  // Restore sidebar collapse preference; otherwise collapse on narrower
  // viewports (including when browser zoom shrinks the CSS viewport).
  useEffect(() => {
    const key = "desknaija.sidebar.collapsed";
    const mq = window.matchMedia("(max-width: 1279px)");
    const read = () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    const stored = read();
    if (stored === "1") setCollapsed(true);
    else if (stored === "0") setCollapsed(false);
    else setCollapsed(mq.matches);

    const onChange = () => {
      if (read() === null) setCollapsed(mq.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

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
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "desknaija.sidebar.collapsed",
          next ? "1" : "0",
        );
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }

  return (
    <StatusCatalogueProvider statuses={statuses}>
      <div className="flex min-h-dvh w-full min-w-0 max-w-full bg-[hsl(var(--bg))]">
        <AppSidebar
          role={role}
          name={name}
          email={email}
          permissions={permissions}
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
            role={role}
            email={email}
            permissions={permissions}
            onMenuClick={() => setMobileOpen(true)}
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
