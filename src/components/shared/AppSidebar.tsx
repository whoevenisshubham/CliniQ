"use client";

import React, { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  Users,
  FileText,
  BarChart3,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Stethoscope,
  Shield,
  FlaskConical,
  HeartPulse,
  CreditCard,
  ClipboardList,
  Globe,
  User,
  BriefcaseMedical,
  Search,
  X,
} from "lucide-react";
import { cn, getInitials } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/shared/ThemeProvider";
import type { UserRole } from "@/lib/types";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
  badge?: string;
  badgeVariant?: "default" | "destructive" | "warning";
}

const NAV_CONFIG: Record<UserRole, NavItem[]> = {
  doctor: [
    { label: "Dashboard", href: "/doctor", icon: Activity, group: "Clinical Core" },
    { label: "Active Consult", href: "/consultations", icon: Stethoscope, group: "Clinical Core" },
    { label: "Patients", href: "/doctor/patients", icon: Users, group: "Clinical Core" },
    { label: "Clinic Queue", href: "/care", icon: ClipboardList, group: "Clinical Core" },
    { label: "EMR Records", href: "/doctor/emr", icon: FileText, group: "Records & Safety" },
    { label: "Safety Alerts", href: "/doctor/alerts", icon: Shield, group: "Records & Safety" },
    { label: "Billing & Generics", href: "/doctor/billing", icon: CreditCard, group: "Records & Safety" },
    { label: "Shared Documents", href: "/records", icon: BriefcaseMedical, group: "Continuity" },
    { label: "Follow-up Care", href: "/continuity", icon: HeartPulse, group: "Continuity" },
  ],
  nurse: [
    { label: "Dashboard", href: "/doctor", icon: Activity, group: "Ward Core" },
    { label: "Patients", href: "/doctor/patients", icon: Users, group: "Ward Core" },
    { label: "Vitals Entry", href: "/doctor/vitals", icon: HeartPulse, group: "Ward Core" },
    { label: "Staff Overview", href: "/staff", icon: Shield, group: "Ward Core" },
  ],
  patient: [
    { label: "My Health Twin", href: "/patient", icon: HeartPulse, group: "Health Overview" },
    { label: "Appointments & Queue", href: "/patient/appointments", icon: ClipboardList, group: "Health Overview" },
    { label: "Prescriptions & Scan", href: "/patient/prescriptions", icon: BriefcaseMedical, group: "Care & Meds" },
    { label: "Reports & Vault", href: "/patient/reports", icon: FileText, group: "Care & Meds" },
    { label: "AI Health Assistant", href: "/patient/chat", icon: Activity, group: "Intelligence" },
    { label: "My Account & Family", href: "/patient/account", icon: User, group: "Preferences" },
    { label: "Shared Documents", href: "/records", icon: Globe, group: "Preferences" },
  ],
  admin: [
    { label: "Overview", href: "/admin", icon: BarChart3, group: "Command" },
    { label: "Analytics", href: "/admin/analytics", icon: Activity, group: "Command" },
    { label: "Consultations", href: "/admin/consultations", icon: ClipboardList, group: "Operations" },
    { label: "User Management", href: "/admin/users", icon: Users, group: "Operations" },
    { label: "Audit Trail", href: "/admin/audit", icon: Shield, group: "Compliance" },
    { label: "Research Releases", href: "/admin/research", icon: FlaskConical, group: "Compliance" },
    { label: "Settings", href: "/admin/settings", icon: Settings, group: "Compliance" },
  ],
  research: [
    { label: "Cohort Insights", href: "/research", icon: FlaskConical, group: "Cohort Explorer" },
    { label: "Epidemiology", href: "/research/epidemiology", icon: Globe, group: "Cohort Explorer" },
    { label: "Case Repository", href: "/research/cases", icon: FileText, group: "Data & Export" },
    { label: "Analytics", href: "/research/analytics", icon: BarChart3, group: "Data & Export" },
  ],
  receptionist: [
    { label: "Front Desk Queue", href: "/receptionist", icon: ClipboardList, group: "Operations" },
    { label: "Clinic Appointments", href: "/care", icon: Users, group: "Operations" },
  ],
};

export const ROLE_META: Record<UserRole, { label: string; badgeClass: string; dot: string }> = {
  doctor: { label: "Physician", badgeClass: "text-[var(--primary)] bg-[var(--primary-soft)]", dot: "bg-blue-500" },
  nurse: { label: "Nurse", badgeClass: "text-teal-600 dark:text-teal-300 bg-teal-500/10", dot: "bg-teal-500" },
  patient: { label: "Patient", badgeClass: "text-[var(--safe)] bg-[var(--safe-bg)]", dot: "bg-emerald-500" },
  admin: { label: "Administrator", badgeClass: "text-violet-600 dark:text-violet-300 bg-violet-500/10", dot: "bg-violet-500" },
  research: { label: "Researcher", badgeClass: "text-[var(--warning)] bg-[var(--warning-bg)]", dot: "bg-amber-500" },
  receptionist: { label: "Front Desk", badgeClass: "text-cyan-700 dark:text-cyan-300 bg-cyan-500/10", dot: "bg-cyan-500" },
};

interface SidebarProps {
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    avatar_url?: string;
  };
  alertCount?: number;
  onSignOut?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenCommandPalette?: () => void;
}

const subscribeCompact = (notify: () => void) => {
  const query = window.matchMedia("(max-width: 1180px)");
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const compactSnapshot = () => window.matchMedia("(max-width: 1180px)").matches;

export function AppSidebar({
  user,
  alertCount = 0,
  onSignOut,
  mobileOpen = false,
  onCloseMobile,
  onOpenCommandPalette,
}: SidebarProps) {
  const pathname = usePathname();
  const historyView = useSearchParams().get("view") === "history";
  const compact = useSyncExternalStore(subscribeCompact, compactSnapshot, () => false);
  const [collapseChoice, setCollapseChoice] = useState<boolean | null>(null);
  const collapsed = collapseChoice ?? compact;

  const navItems = NAV_CONFIG[user.role] ?? NAV_CONFIG.patient;
  const roleMeta = ROLE_META[user.role] ?? ROLE_META.patient;
  const showCommandShortcut = user.role === "doctor" || user.role === "admin";

  // Group items while preserving order
  const groups = React.useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of navItems) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [navItems]);

  const renderSidebarBody = (isCollapsed: boolean, isMobileSheet: boolean) => (
    <div className="flex h-full flex-col bg-[var(--sidebar-bg)] text-[var(--foreground)] select-none">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 h-14 border-b border-[var(--sidebar-border)] shrink-0">
        <Link href="/" className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center justify-center w-8 h-8 rounded-xl bg-gradient-to-br from-[var(--primary)] to-[var(--accent)] text-white shadow-[var(--shadow-sm)] shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          {!isCollapsed && (
            <div className="overflow-hidden">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-[var(--foreground)]">
                  CLINIQ<span className="text-[var(--primary)]">+</span>
                </span>
                <span className="rounded px-1 py-0.2 text-[9px] font-mono font-semibold bg-[var(--primary-soft)] text-[var(--primary)]">
                  OS
                </span>
              </div>
              <p className="text-[10px] text-[var(--foreground-subtle)] font-mono -mt-0.5 truncate">
                Clinical Workspace
              </p>
            </div>
          )}
        </Link>

        {isMobileSheet && onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="p-1.5 rounded-lg text-[var(--foreground-muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Identity Card */}
      <div className="px-3 py-3 border-b border-[var(--sidebar-border)] shrink-0">
        <div
          className={cn(
            "flex items-center gap-2.5 rounded-xl p-2 bg-[var(--surface)]/75 border border-[var(--border-subtle)]",
            isCollapsed && "justify-center p-1.5"
          )}
        >
          <div className="relative shrink-0">
            <Avatar className="w-8 h-8 ring-1 ring-[var(--border)]">
              <AvatarImage src={user.avatar_url} alt={user.name} />
              <AvatarFallback>{getInitials(user.name)}</AvatarFallback>
            </Avatar>
            <span
              className={cn(
                "absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[var(--surface)]",
                roleMeta.dot
              )}
            />
          </div>
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[var(--foreground)] truncate">
                {user.name}
              </p>
              <span
                className={cn(
                  "inline-flex items-center rounded-md px-1.5 py-0.2 text-[10px] font-semibold mt-0.5",
                  roleMeta.badgeClass
                )}
              >
                {roleMeta.label}
              </span>
            </div>
          )}
        </div>

        {!isCollapsed && showCommandShortcut && onOpenCommandPalette && (
          <button
            type="button"
            onClick={() => {
              onOpenCommandPalette();
              onCloseMobile?.();
            }}
            className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--foreground-muted)] hover:border-[var(--primary)]/50 hover:text-[var(--foreground)] transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
              <span>Quick jump...</span>
            </span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--background-secondary)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--foreground-subtle)]">
              ⌘K
            </kbd>
          </button>
        )}
      </div>

      {/* Grouped Navigation */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {groups.map(([groupName, items]) => (
          <div key={groupName} className="space-y-1">
            {!isCollapsed && (
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--foreground-subtle)]">
                {groupName}
              </p>
            )}
            <div className="space-y-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/consultations?view=history"
                    ? pathname === "/consultations" && historyView
                    : item.href === "/consultations"
                    ? pathname === "/consultations" && !historyView
                    : pathname === item.href;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => onCloseMobile?.()}
                    aria-label={item.label}
                    aria-current={isActive ? "page" : undefined}
                    title={isCollapsed ? item.label : undefined}
                    className={cn(
                      "group relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors",
                      isCollapsed && "justify-center px-0",
                      isActive
                        ? "bg-[var(--surface)] text-[var(--foreground)] shadow-[var(--shadow-xs)] border border-[var(--border)]"
                        : "text-[var(--foreground-muted)] hover:bg-[var(--surface)]/65 hover:text-[var(--foreground)] border border-transparent"
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId={isMobileSheet ? "sidebar-active-mobile" : "sidebar-active-desktop"}
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--primary)]"
                      />
                    )}
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0 transition-colors",
                        isActive
                          ? "text-[var(--primary)]"
                          : "text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
                      )}
                    />
                    {!isCollapsed && <span className="flex-1 truncate">{item.label}</span>}
                    {!isCollapsed && item.badge && (
                      <Badge
                        variant={item.badgeVariant === "destructive" ? "destructive" : "default"}
                        className="text-[9px] px-1.5 py-0 h-4"
                      >
                        {item.badge}
                      </Badge>
                    )}
                    {!isCollapsed && item.href === "/doctor/alerts" && alertCount > 0 && (
                      <Badge variant="destructive" className="text-[9px] px-1.5 py-0 h-4">
                        {alertCount}
                      </Badge>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Actions */}
      <div className="px-2.5 py-3 border-t border-[var(--sidebar-border)] space-y-1.5 shrink-0">
        {isMobileSheet && (
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[11px] font-medium text-[var(--foreground-muted)]">Appearance</span>
            <ThemeToggle />
          </div>
        )}
        <button
          type="button"
          onClick={onSignOut}
          title={isCollapsed ? "Sign Out" : undefined}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--critical)] hover:bg-[var(--critical-bg)] transition-colors",
            isCollapsed && "justify-center px-0"
          )}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!isCollapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop & Tablet Collapsible Sidebar */}
      <aside
        className={cn(
          "relative hidden md:flex flex-col h-screen border-r border-[var(--sidebar-border)] shrink-0 z-20 overflow-hidden transition-[width] duration-200 ease-out",
          collapsed ? "w-[68px]" : "w-[260px]"
        )}
      >
        {renderSidebarBody(collapsed, false)}

        <button
          type="button"
          onClick={() => setCollapseChoice(!collapsed)}
          aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
          aria-expanded={!collapsed}
          className="absolute right-1.5 top-11 flex items-center justify-center w-6 h-6 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:border-[var(--primary)]/50 transition-colors z-30 shadow-[var(--shadow-sm)]"
        >
          {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />}
        </button>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 34 }}
              className="fixed inset-y-0 left-0 w-72 max-w-[85vw] border-r border-[var(--sidebar-border)] shadow-[var(--shadow-lg)] z-50"
            >
              {renderSidebarBody(false, true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
