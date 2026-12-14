"use client";

import React, { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ClipboardList,
  Command,
  CreditCard,
  FileText,
  Loader2,
  Pill,
  Search,
  Shield,
  Stethoscope,
  Tag,
  Users,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { computeBilling } from "@/lib/billing-engine";
import { DRUG_DATABASE, type DrugEntry } from "@/lib/jan-aushadhi";
import { useConsultationStore } from "@/store/consultationStore";
import type { IcdCode, UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ClinicalCommandPaletteProps {
  role: UserRole;
}

interface PatientHit {
  id: string;
  name: string;
  phone?: string;
  chronic_conditions?: string[];
}

const DOCTOR_ROUTES = [
  { label: "Doctor Dashboard", href: "/doctor", icon: Activity },
  { label: "Active Consultation", href: "/consultations", icon: Stethoscope },
  { label: "Patient Registry", href: "/doctor/patients", icon: Users },
  { label: "EMR Records", href: "/doctor/emr", icon: ClipboardList },
  { label: "Safety Alerts", href: "/doctor/alerts", icon: Shield },
  { label: "Billing & Jan Aushadhi", href: "/doctor/billing", icon: CreditCard },
  { label: "Shared Documents", href: "/records", icon: FileText },
];

const ADMIN_ROUTES = [
  { label: "Admin Overview", href: "/admin", icon: Activity },
  { label: "All Consultations", href: "/admin/consultations", icon: ClipboardList },
  { label: "User Management", href: "/admin/users", icon: Users },
  { label: "Audit Trail", href: "/admin/audit", icon: Shield },
  { label: "Analytics", href: "/admin/analytics", icon: FileText },
  { label: "Settings", href: "/admin/settings", icon: Command },
];

export function ClinicalCommandPalette({ role }: ClinicalCommandPaletteProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [patients, setPatients] = useState<PatientHit[]>([]);
  const [icdResults, setIcdResults] = useState<Array<{ code: string; description: string }>>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const isConsultationPage = pathname?.startsWith("/consultations") || pathname?.startsWith("/doctor/consultation");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const [pRes, icdRes] = await Promise.all([
          fetch(`/api/patients?q=${encodeURIComponent(trimmed)}`, { cache: "no-store" }).catch(() => null),
          trimmed.length >= 2
            ? fetch(`/api/icd/search?q=${encodeURIComponent(trimmed)}&limit=6`, { cache: "no-store" }).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (pRes && pRes.ok) {
          const pJson = (await pRes.json()) as { patients?: PatientHit[] };
          setPatients((pJson.patients ?? []).slice(0, 5));
        }
        if (icdRes && icdRes.ok) {
          const iJson = (await icdRes.json()) as { results?: Array<{ code: string; description: string }> };
          setIcdResults((iJson.results ?? []).slice(0, 6));
        } else if (trimmed.length < 2) {
          setIcdResults([]);
        }
      } finally {
        setIsSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, open]);

  const routes = useMemo(() => {
    const base = role === "admin" ? ADMIN_ROUTES : DOCTOR_ROUTES;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((r) => r.label.toLowerCase().includes(q));
  }, [role, query]);

  const drugHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DRUG_DATABASE.slice(0, 4);
    return DRUG_DATABASE.filter(
      (d) =>
        d.molecule.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.brand_examples.some((b) => b.includes(q))
    ).slice(0, 6);
  }, [query]);

  const handleSelectIcd = (item: { code: string; description: string }) => {
    const icd: IcdCode = { code: item.code, description: item.description, confidence: 1 };
    if (isConsultationPage) {
      window.dispatchEvent(
        new CustomEvent("cliniq:command-action", { detail: { type: "add_icd", icd } })
      );
      setFeedback(`Added ICD ${item.code} to active EMR`);
      setTimeout(() => {
        setFeedback(null);
        setOpen(false);
      }, 650);
    } else {
      setOpen(false);
      router.push("/consultations");
    }
  };

  const handleSelectDrug = (drug: DrugEntry) => {
    if (isConsultationPage) {
      const store = useConsultationStore.getState();
      const currentItems = store.billing_draft.line_items ?? [];
      const jaTotal = Math.round(drug.jan_aushadhi_price_per_unit * 14);
      const nextItems = [
        ...currentItems.filter((it) => !it.description.toLowerCase().includes(drug.molecule.toLowerCase())),
        {
          description: `Jan Aushadhi: ${drug.molecule} (14d)`,
          category: "medication" as const,
          quantity: 14,
          unit_price: drug.jan_aushadhi_price_per_unit,
          total: jaTotal,
        },
      ];
      const computed = computeBilling({
        durationMs: store.scribe.duration_ms,
        transcript: store.scribe.full_transcript,
        existingItems: nextItems,
      });
      store.updateBillingDraft({
        line_items: nextItems,
        subtotal: computed.subtotal,
        tax: computed.tax,
        total: computed.total,
      });
      window.dispatchEvent(
        new CustomEvent("cliniq:command-action", { detail: { type: "add_ja_med", drug } })
      );
      setFeedback(`Swapped/added ${drug.molecule} (₹${jaTotal} Jan Aushadhi)`);
      setTimeout(() => {
        setFeedback(null);
        setOpen(false);
      }, 650);
    } else {
      setOpen(false);
      router.push("/doctor/billing");
    }
  };

  if (role !== "doctor" && role !== "admin") return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-30 hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--border)] bg-[var(--card)]/90 backdrop-blur text-xs text-[var(--foreground-muted)] hover:text-[var(--foreground)] shadow-lg transition-colors"
        title="Open Clinical Command Palette (Ctrl+K / Cmd+K)"
      >
        <Command className="w-3.5 h-3.5 text-blue-400" />
        <span>Quick Search</span>
        <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)]">
          ⌘K
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/60 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border)]">
              <Search className="w-4 h-4 text-blue-400 shrink-0" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search patients, routes, ICD-10 codes, or Jan Aushadhi generics..."
                className="flex-1 bg-transparent text-sm outline-none text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)]"
              />
              {isSearching && <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {feedback && (
              <div className="px-4 py-2 bg-emerald-500/15 border-b border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                {feedback}
              </div>
            )}

            <div className="max-h-[60vh] overflow-y-auto p-3 space-y-4">
              {/* Navigation */}
              {routes.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] px-2">
                    Navigation
                  </p>
                  {routes.map((r) => {
                    const Icon = r.icon;
                    return (
                      <button
                        key={r.href}
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          router.push(r.href);
                        }}
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)] transition-colors text-left"
                      >
                        <Icon className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="flex-1">{r.label}</span>
                        <span className="text-[10px] font-mono text-[var(--foreground-subtle)]">{r.href}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Patients */}
              {patients.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] px-2">
                    Patients
                  </p>
                  {patients.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        router.push(`/consultations?patient=${encodeURIComponent(p.name)}`);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)] transition-colors text-left"
                    >
                      <span className="font-medium">{p.name}</span>
                      <span className="text-[10px] text-[var(--foreground-subtle)]">
                        {p.chronic_conditions?.slice(0, 2).join(", ") || p.phone || "Open consult"}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* ICD-10 */}
              {icdResults.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] px-2">
                    ICD-10-CM Codes {isConsultationPage ? "· Click to insert into EMR" : ""}
                  </p>
                  {icdResults.map((icd) => (
                    <button
                      key={icd.code}
                      type="button"
                      onClick={() => handleSelectIcd(icd)}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs hover:bg-[var(--surface-elevated)] transition-colors text-left"
                    >
                      <Tag className="w-3 h-3 text-purple-400 shrink-0" />
                      <Badge variant="outline" className="font-mono text-[10px] shrink-0">
                        {icd.code}
                      </Badge>
                      <span className="text-[var(--foreground)] truncate">{icd.description}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Jan Aushadhi */}
              {drugHits.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] px-2">
                    Jan Aushadhi Generics {isConsultationPage ? "· Click to add & sync billing" : ""}
                  </p>
                  {drugHits.map((d) => (
                    <button
                      key={d.molecule}
                      type="button"
                      onClick={() => handleSelectDrug(d)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs hover:bg-[var(--surface-elevated)] transition-colors text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Pill className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="font-medium text-[var(--foreground)] capitalize truncate">
                          {d.molecule}
                        </span>
                        <span className="text-[10px] text-[var(--foreground-subtle)] truncate">
                          ({d.brand_examples.slice(0, 2).join(", ")})
                        </span>
                      </div>
                      <span className={cn("text-[10px] font-mono shrink-0 text-emerald-400")}>
                        ₹{d.jan_aushadhi_price_per_unit}/{d.unit} (vs ₹{d.brand_price_per_unit})
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
