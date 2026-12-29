"use client";

import { useEffect, useState } from "react";
import {
  Moon,
  Sun,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import { THEME_EVENT, THEME_STORAGE_KEY } from "@/theme";

type Theme = "light" | "dark";

function currentTheme(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(next: Theme, persist: boolean) {
  const root = document.documentElement;
  root.classList.toggle("dark", next === "dark");
  root.style.colorScheme = next;
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* storage unavailable - apply for this tab only */
    }
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

/**
 * Applies the chosen light/dark theme to the document and keeps every toggle
 * on the page in sync. With no stored choice the app stays on its default
 * Platinum + Corporate Blue light theme.
 */
export function ThemeToggle({
  tone = "default",
  className,
}: {
  tone?: "default" | "outline" | "onDark";
  className?: string;
}) {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    const sync = () => setTheme(currentTheme());
    sync();

    window.addEventListener(THEME_EVENT, sync);
    window.addEventListener("storage", sync);

    return () => {
      window.removeEventListener(THEME_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  function toggle() {
    applyTheme(theme === "dark" ? "light" : "dark", true);
    setTheme(currentTheme());
  }

  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={cn(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2",
        tone === "onDark"
          ? "text-white/75 hover:bg-white/10 hover:text-white focus-visible:ring-[#7FA3BF]"
          : tone === "outline"
            ? "border border-border/70 bg-card text-muted-foreground shadow-xs hover:bg-accent hover:text-foreground focus-visible:ring-ring/50"
            : "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50",
        className,
      )}
    >
      {/* CSS-driven so the icon is right on first paint, before hydration. */}
      <Sun className="hidden h-[18px] w-[18px] dark:block" aria-hidden="true" />
      <Moon className="h-[18px] w-[18px] dark:hidden" aria-hidden="true" />
    </button>
  );
}
