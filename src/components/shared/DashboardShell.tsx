"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Activity, ChevronRight, Menu, Search } from "lucide-react";
import { announceSessionChange } from "@/lib/client/session-events";
import { AppSidebar, ROLE_META } from "./AppSidebar";
import { ClinicalCommandPalette } from "./ClinicalCommandPalette";
import { DemoSessionPanel } from "./DemoSessionPanel";
import { ThemeToggle } from "./ThemeProvider";
import type { UserRole } from "@/lib/types";
import { useConsultationStore } from "@/store/consultationStore";
import { configureOfflineActor } from "@/lib/offline-queue";

interface DashboardShellProps {
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    avatar_url?: string;
  };
  children: React.ReactNode;
}

const SEGMENT_LABELS: Record<string, string> = {
  doctor: "Doctor",
  patients: "Patients",
  consultations: "Live Consultation",
  emr: "EMR Records",
  alerts: "Safety Alerts",
  billing: "Billing & Jan Aushadhi",
  patient: "Patient Portal",
  reports: "Reports & Vault",
  prescriptions: "Prescriptions",
  appointments: "Appointments & Queue",
  chat: "AI Health Assistant",
  account: "Account & Family",
  receptionist: "Front Desk",
  admin: "Administration",
  users: "User Management",
  audit: "Audit Trail",
  analytics: "Analytics",
  settings: "Settings",
  research: "Research",
  epidemiology: "Epidemiology",
  cases: "Case Cohort",
  care: "Clinic Queue",
  records: "Shared Documents",
  continuity: "Follow-up Care",
};

export function DashboardShell({ user, children }: DashboardShellProps) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    configureOfflineActor(user.id);
    return () => configureOfflineActor(null);
  }, [user.id]);

  const handleSignOut = async () => {
    setSignOutError(null);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      configureOfflineActor(null);
      useConsultationStore.getState().resetAll();
      announceSessionChange();
      window.location.assign("/login");
    } catch {
      setSignOutError("Sign-out could not be completed. Please try again.");
    }
  };

  const breadcrumbs = useMemo(() => {
    const parts = (pathname ?? "").split("/").filter(Boolean);
    return parts.map((segment, index) => ({
      label: SEGMENT_LABELS[segment] ?? segment.replace(/-/g, " "),
      href: "/" + parts.slice(0, index + 1).join("/"),
      isLast: index === parts.length - 1,
    }));
  }, [pathname]);

  const roleMeta = ROLE_META[user.role] ?? ROLE_META.patient;
  const supportsCommandPalette = user.role === "doctor" || user.role === "admin";

  const triggerCommandPalette = () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })
    );
  };

  return (
    <div className="role-shell flex h-screen overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      <a className="skip-link" href="#workspace-main">
        Skip to workspace
      </a>

      <AppSidebar
        user={user}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onOpenCommandPalette={supportsCommandPalette ? triggerCommandPalette : undefined}
      />

      <ClinicalCommandPalette role={user.role} />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global Workspace Utility Topbar */}
        <header className="surface-glass sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs min-w-0 truncate">
              <Link
                href="/"
                className="hidden sm:inline-flex items-center gap-1 font-semibold text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              >
                <Activity className="w-3.5 h-3.5 text-[var(--primary)]" />
                <span>CliniQ+</span>
              </Link>
              {breadcrumbs.map((crumb) => (
                <React.Fragment key={crumb.href}>
                  <ChevronRight className="hidden sm:block w-3.5 h-3.5 text-[var(--foreground-subtle)] shrink-0" />
                  {crumb.isLast ? (
                    <span className="font-semibold text-[var(--foreground)] truncate capitalize">
                      {crumb.label}
                    </span>
                  ) : (
                    <Link
                      href={crumb.href}
                      className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] truncate capitalize"
                    >
                      {crumb.label}
                    </Link>
                  )}
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {supportsCommandPalette && (
              <button
                type="button"
                onClick={triggerCommandPalette}
                aria-label="Open clinical command palette"
                className="hidden lg:inline-flex items-center gap-2 h-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--foreground-muted)] hover:border-[var(--primary)]/50 hover:text-[var(--foreground)] transition-colors"
              >
                <Search className="w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
                <span>Search patients, ICD-10, generics</span>
                <kbd className="rounded border border-[var(--border)] bg-[var(--background-secondary)] px-1.5 py-0.2 font-mono text-[10px]">
                  ⌘K
                </kbd>
              </button>
            )}

            <DemoSessionPanel email={user.email} variant="compact" />

            <span
              className={`hidden lg:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${roleMeta.badgeClass}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${roleMeta.dot}`} />
              {roleMeta.label}
            </span>

            <ThemeToggle compact className="hidden md:inline-flex" />
            <ThemeToggle compact className="md:hidden" />
          </div>
        </header>

        <main id="workspace-main" className="min-w-0 flex-1 overflow-y-auto">
          {signOutError && (
            <p
              role="alert"
              className="mx-6 mt-4 rounded-xl border border-[var(--critical-border)] bg-[var(--critical-bg)] px-4 py-2.5 text-xs text-[var(--critical)]"
            >
              {signOutError}
            </p>
          )}
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className="h-full"
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
