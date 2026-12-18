import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Database,
  FlaskConical,
  HeartPulse,
  Layers,
  Lock,
  QrCode,
  Radio,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Users,
} from "lucide-react";
import { ThemeToggle } from "@/components/shared/ThemeProvider";
import { LandingShowcase } from "@/components/landing/LandingShowcase";
import { LandingWorkflowSvg } from "@/components/landing/LandingWorkflowSvg";
import { LandingMotionOrchestrator } from "@/components/landing/LandingMotionOrchestrator";

const ROLE_MODULES = [
  {
    role: "Clinician Cockpit",
    route: "/doctor & /consultations",
    icon: Stethoscope,
    accent: "text-[var(--primary)]",
    bg: "bg-[var(--primary-soft)]",
    summary:
      "Ambient OPD workstation combining live Hinglish transcription, 3-agent delta synthesis, clinician field locks, NIH ICD-10-CM search, safety alerts, and atomic Rx signing.",
    capabilities: [
      "3-Agent SSE orchestration (Scribe → Safety → Translator)",
      "Bidirectional transcript ↔ EMR provenance highlighting",
      "Clinician field locks + chronological revision diff history",
      "Jan Aushadhi generic optimizer + live OPD billing ledger",
    ],
  },
  {
    role: "Patient Digital Twin & Portal",
    route: "/patient/**",
    icon: HeartPulse,
    accent: "text-[var(--safe)]",
    bg: "bg-[var(--safe-bg)]",
    summary:
      "Patients own a longitudinal view of vitals, approved clinical records, medication adherence streaks, waiting-room rank, and cited RAG explanations.",
    capabilities: [
      "PostgreSQL FTS + Trigram RAG with PDF.js page jump",
      "4-generation interactive Family Health Graph & vital trends",
      "Vernacular care handouts (English / Hindi / Hinglish)",
      "Granular patient sharing & research consent switches",
    ],
  },
  {
    role: "Front-Desk Command Center",
    route: "/receptionist",
    icon: Radio,
    accent: "text-[var(--info)]",
    bg: "bg-[var(--info-bg)]",
    summary:
      "Zero-refresh OPD coordination linking walk-in registration, triage vitals capture, and priority queues straight into doctor and patient waiting-room screens.",
    capabilities: [
      "Supabase Realtime Broadcast with automatic SSE fallback",
      "Instant walk-in registration & priority queue tokens",
      "Vitals handoff straight into consultation draft snapshot",
      "Live provider availability & appointment scheduling",
    ],
  },
  {
    role: "Administration & Audit",
    route: "/admin/**",
    icon: ShieldCheck,
    accent: "text-violet-600 dark:text-violet-400",
    bg: "bg-violet-500/10",
    summary:
      "Operational governance across workspace users, consultation throughput, AI telemetry, and a cryptographically linked append-only audit trail.",
    capabilities: [
      "Workspace-scoped user provisioning & care-relationship grants",
      "Chained SHA-256 hash verification across audit_log",
      "Recharts clinical volume, billing & safety alert analytics",
      "Model & speech pipeline configuration controls",
    ],
  },
  {
    role: "Consented Research Analytics",
    route: "/research",
    icon: FlaskConical,
    accent: "text-[var(--warning)]",
    bg: "bg-[var(--warning-bg)]",
    summary:
      "De-identified epidemiological insights restricted strictly to explicitly consented clinical records—surfacing cohort patterns without exposing PHI.",
    capabilities: [
      "Consented population counts, age strata & ICD diagnosis trends",
      "Zero raw patient identifier leakage in aggregate views",
      "Seasonal clinical signal context for OPD differentials",
      "Verified CSV research dataset export",
    ],
  },
];

const ARCHITECTURE_PILLARS = [
  {
    icon: Lock,
    title: "PostgreSQL RLS & Trigger Immutability",
    detail:
      "Database triggers (`approved_immutable` + 8-key `validate_clinical_snapshot`) guarantee finalized clinical versions remain tamper-evident after sign-off.",
  },
  {
    icon: Database,
    title: "Hybrid Vector + Full-Text Retrieval",
    detail:
      "PostgreSQL tsvector full-text search and pg_trgm fuzzy ranking inside match_patient_knowledge() retrieve scoped excerpts with exact PDF page-jump citations.",
  },
  {
    icon: QrCode,
    title: "QR-Verified Prescriptions & Hash Chain",
    detail:
      "Every approved consultation appends to a chained `audit_log` and embeds a scannable zero-PHI `/verify/[hash]` cryptographic proof footer.",
  },
  {
    icon: Layers,
    title: "Resilient Speech & Rural Offline Sync",
    detail:
      "Ephemeral 60-second Deepgram tokens fall back cleanly to chunked transcription while IndexedDB draft queues protect rural consultations offline.",
  },
];

export default function HomePage() {
  return (
    <LandingMotionOrchestrator>
      <div className="role-shell min-h-screen bg-[var(--background)] text-[var(--foreground)]">
        {/* ─── Sticky Glass Navigation ───────────────────────────────────── */}
        <header className="surface-glass sticky top-0 z-40 border-b border-[var(--border)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2.5 shrink-0">
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[var(--primary)] to-[var(--accent)] flex items-center justify-center shadow-[var(--shadow-sm)] text-white">
                <Activity className="w-5 h-5" />
              </span>
              <span className="flex flex-col leading-none">
                <span className="text-base font-bold tracking-tight text-[var(--foreground)]">
                  CLINIQ<span className="text-[var(--primary)]">+</span>
                </span>
                <span className="text-[10px] font-mono font-medium text-[var(--foreground-subtle)] tracking-wider">
                  CLINICAL INTELLIGENCE OS
                </span>
              </span>
            </Link>

            <nav aria-label="Primary sections" className="hidden lg:flex items-center gap-7 text-xs font-medium text-[var(--foreground-muted)]">
              <a href="#platform" className="hover:text-[var(--foreground)] transition-colors">
                Platform
              </a>
              <a href="#flow" className="hover:text-[var(--foreground)] transition-colors">
                Live Pipeline
              </a>
              <a href="#roles" className="hover:text-[var(--foreground)] transition-colors">
                5-Role Suite
              </a>
              <a href="#architecture" className="hover:text-[var(--foreground)] transition-colors">
                Architecture &amp; Trust
              </a>
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggle compact className="lg:hidden" />
              <ThemeToggle className="hidden lg:inline-flex" />
              <Link
                href="/login"
                className="hidden sm:inline-flex items-center px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] transition-colors whitespace-nowrap"
              >
                Demo Sign-In
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold transition-all active:scale-[0.98] shadow-[var(--shadow-sm)] whitespace-nowrap"
              >
                <span>Open App</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </header>

        <main>
          {/* ─── Hero Composition ────────────────────────────────────────── */}
          <section id="platform" className="relative overflow-hidden ambient-mesh border-b border-[var(--border)]">
            <div className="pointer-events-none absolute inset-0 clinical-grid opacity-70" aria-hidden="true" />
            <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <div className="lg:col-span-6 space-y-6">
                <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/90 shadow-[var(--shadow-xs)] text-xs font-medium text-[var(--foreground-muted)]">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--primary)]" />
                  <span>Ambient Hinglish Scribe · Hybrid RAG · QR-Sealed Rx</span>
                </div>

                <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-bold tracking-tight leading-[1.06] text-[var(--foreground)]">
                  Clinical encounters, turned into{" "}
                  <span className="bg-gradient-to-r from-[var(--primary)] to-[var(--accent)] bg-clip-text text-transparent">
                    verifiable care records.
                  </span>
                </h1>

                <p className="text-base sm:text-lg leading-relaxed text-[var(--foreground-muted)] max-w-xl">
                  CliniQ+ unifies live multi-language consultation capture, clinician-locked EMR
                  synthesis, allergy &amp; DDI guards, Jan Aushadhi cost optimization, and patient
                  Digital Twin continuity on one PostgreSQL-backed clinical platform.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-sm font-semibold transition-all active:scale-[0.98] shadow-[var(--shadow-md)]"
                  >
                    <span>Explore Demo Roles</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                  <a
                    href="#flow"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[var(--foreground)] text-sm font-semibold transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 text-[var(--primary)]" />
                    <span>Inspect Clinical Flow</span>
                  </a>
                </div>

                {/* Spec Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-5 border-t border-[var(--border)]">
                  {[
                    { title: "5 Role Workspaces", sub: "Doctor to Research" },
                    { title: "3-Agent SSE", sub: "Live orchestration" },
                    { title: "SHA-256 Sealed", sub: "Immutable EMR rows" },
                    { title: "Postgres FTS + Trigram", sub: "Cited PDF jump" },
                  ].map((spec) => (
                    <div key={spec.title} className="space-y-0.5">
                      <p className="text-xs sm:text-sm font-bold text-[var(--foreground)]">{spec.title}</p>
                      <p className="text-[11px] text-[var(--foreground-muted)]">{spec.sub}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-6">
                <LandingShowcase />
              </div>
            </div>
          </section>

          {/* ─── Interactive SVG Workflow Visualization ────────────────────── */}
          <section id="flow" data-gsap="reveal" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-22 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--primary)] font-semibold">
                  Interactive Encounter Architecture
                </p>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--foreground)]">
                  From live voice capture to tamper-evident medical record.
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-[var(--foreground-muted)] max-w-md">
                Every transition preserves clinician authority, prevents AI overwrite of locked
                fields, and binds the final snapshot to an immutable hash chain.
              </p>
            </div>

            <LandingWorkflowSvg />
          </section>

          {/* ─── 5-Role Suite Bento Grid ─────────────────────────────────── */}
          <section id="roles" className="border-t border-[var(--border)] bg-[var(--background-secondary)]/55">
            <div data-gsap="reveal" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--primary)] font-semibold">
                    Complete Multi-Role Suite
                  </p>
                  <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--foreground)]">
                    Built for every clinical role — with zero stripped depth.
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-[var(--foreground-muted)] max-w-md">
                  Backed by Supabase PostgreSQL, row-level policies, and deterministic synthetic
                  portfolio fixtures so every chart and workflow operates end-to-end.
                </p>
              </div>

              <div data-gsap="stagger-group" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {ROLE_MODULES.map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.role}
                      data-gsap="stagger-item"
                      className={`group rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col justify-between gap-5 shadow-[var(--shadow-sm)] hover:border-[var(--primary)]/50 hover:shadow-[var(--shadow-md)] transition-all duration-200 ${
                        idx === 0 ? "lg:col-span-2" : ""
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className={`w-10 h-10 rounded-xl ${item.bg} flex items-center justify-center`}>
                            <Icon className={`w-5 h-5 ${item.accent}`} />
                          </div>
                          <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--background-secondary)] text-[var(--foreground-muted)]">
                            {item.route}
                          </span>
                        </div>
                        <h3 className="text-lg font-bold text-[var(--foreground)]">{item.role}</h3>
                        <p className="text-sm leading-relaxed text-[var(--foreground-muted)]">
                          {item.summary}
                        </p>
                      </div>

                      <ul className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
                        {item.capabilities.map((cap) => (
                          <li key={cap} className="flex items-start gap-2 text-xs text-[var(--foreground-muted)]">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--safe)] shrink-0 mt-0.5" />
                            <span>{cap}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ─── Trust, Security & Honesty Section ───────────────────────── */}
          <section id="architecture" data-gsap="reveal" className="border-t border-[var(--border)] max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-4 space-y-3">
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--primary)] font-semibold">
                  Systems Integrity &amp; Scope
                </p>
                <h2 className="text-3xl font-bold tracking-tight text-[var(--foreground)]">
                  Strict invariants, explicit boundaries.
                </h2>
                <p className="text-sm leading-relaxed text-[var(--foreground-muted)]">
                  All AI extraction, Deepgram token minting, authorization resolution, and EMR
                  sealing run strictly on Next.js server routes over Supabase PostgreSQL. Built as
                  a comprehensive engineering product using deterministic synthetic records — not a
                  certified medical device.
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  {[
                    "Next.js 16 App Router",
                    "React 19",
                    "TypeScript",
                    "Supabase RLS",
                    "Postgres FTS + pg_trgm",
                    "Deepgram Nova-3",
                    "Groq LLM",
                  ].map((tech) => (
                    <span
                      key={tech}
                      className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>

              <div data-gsap="stagger-group" className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {ARCHITECTURE_PILLARS.map((pillar) => {
                  const Icon = pillar.icon;
                  return (
                    <div
                      key={pillar.title}
                      data-gsap="stagger-item"
                      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2.5 shadow-[var(--shadow-sm)]"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center">
                          <Icon className="w-4 h-4 text-[var(--primary)]" />
                        </span>
                        <h3 className="text-sm font-bold text-[var(--foreground)]">{pillar.title}</h3>
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--foreground-muted)]">
                        {pillar.detail}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ─── Conversion Banner ───────────────────────────────────────── */}
          <section data-gsap="reveal" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 lg:pb-24">
            <div className="gradient-border rounded-3xl p-8 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 shadow-[var(--shadow-md)]">
              <div className="space-y-2 max-w-xl">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--foreground)]">
                  Explore all 5 roles in under 10 seconds.
                </h2>
                <p className="text-sm text-[var(--foreground-muted)]">
                  Sign in with Google for instant Patient Portal onboarding, or launch any role via
                  Quick Synthetic Demo Sign-In.
                </p>
              </div>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-sm font-semibold transition-all active:scale-[0.98] shadow-[var(--shadow-sm)] shrink-0"
              >
                <Users className="w-4 h-4" />
                <span>Open Interactive Workspace</span>
              </Link>
            </div>
          </section>
        </main>

        {/* ─── Footer ────────────────────────────────────────────────────── */}
        <footer className="border-t border-[var(--border)] bg-[var(--background-secondary)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[var(--foreground)]">
                  CLINIQ<span className="text-[var(--primary)]">+</span>
                </span>
                <span className="text-[11px] font-mono text-[var(--foreground-subtle)]">V2</span>
              </div>
              <p className="text-xs text-[var(--foreground-muted)] max-w-md">
                Full-stack healthcare engineering product built with deterministic synthetic records.
                For demonstration and engineering review only; not intended for live medical triage.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--foreground-muted)]">
              <a href="#platform" className="hover:text-[var(--foreground)] transition-colors">
                Overview
              </a>
              <a href="#flow" className="hover:text-[var(--foreground)] transition-colors">
                Pipeline
              </a>
              <a href="#roles" className="hover:text-[var(--foreground)] transition-colors">
                Workspaces
              </a>
              <a href="#architecture" className="hover:text-[var(--foreground)] transition-colors">
                Security
              </a>
              <Link href="/login" className="font-semibold text-[var(--primary)] hover:underline">
                Sign In
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </LandingMotionOrchestrator>
  );
}
