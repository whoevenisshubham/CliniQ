"use client";

import React, { useSyncExternalStore } from "react";
import { ThemeProvider as Provider, useTheme } from "next-themes";
import { MotionConfig } from "framer-motion";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <Provider attribute="class" defaultTheme="system" enableSystem>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </Provider>
  );
}

const emptySubscribe = () => () => {};

export function ThemeToggle({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const isDark = mounted ? resolvedTheme === "dark" : false;

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-elevated)] transition-all duration-150 active:scale-[0.97] min-h-9",
        compact ? "w-9 px-0" : "px-3 py-1.5",
        className
      )}
    >
      {isDark ? (
        <Sun className="w-3.5 h-3.5 text-amber-400 transition-transform duration-200" />
      ) : (
        <Moon className="w-3.5 h-3.5 text-[var(--primary)] transition-transform duration-200" />
      )}
      {!compact && <span>{mounted ? (isDark ? "Light" : "Dark") : "Theme"}</span>}
    </button>
  );
}
