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

const ROLE_MODULES = [
  {
    role: "Clinician Cockpit",
    route: "/doctor & /consultations",
    icon: Stethoscope,
    accent: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-500/10",
    summary:
      "Full ambient OPD workstation combining live Hinglish transcription, multi-agent extraction, clinician field locks, ICD-10-CM search, safety alerts, and atomic Rx signing.",
    capabilities: [
      "3-Agent SSE orchestration (Scribe -> Safety -> Translator)",
      "Bidirectional transcript <-> EMR provenance highlighting",
      "Clinician locks prevent AI overwrites + revision diff history",
      "Jan Aushadhi generic optimizer + live OPD billing ledger",
    ],
  },
  {
    role: "Patient Digital Twin & Portal",
    route: "/patient/**",
    icon: HeartPulse,
    accent: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10",
    summary:
      "Patients own a longitudinal view of vitals, approved consultation notes, medication adherence, waiting-room position, and citation-grounded RAG explanations.",
    capabilities: [
      "Hybrid RAG (pgvector + Postgres FTS) with PDF.js page jump",
      "4-generation interactive Family Health Graph & vital trends",
      "Vernacular care handouts (English / Hindi / Hinglish)",
      "Granular ABDM-style privacy & research consent switches",
    ],
  },
  {
    role: "Front-Desk Command Center",
    route: "/receptionist",
    icon: Radio,
    accent: "text-cyan-600 dark:text-cyan-400",
    bg: "bg-cyan-500/10",
    summary:
      "Zero-refresh OPD coordination linking registration, triage vital capture, and walk-in queues into doctor and patient waiting-room screens.",
    capabilities: [
      "Supabase Realtime Broadcast with automatic SSE fallback",
      "Instant walk-in registration & priority queue tokens",
      "Vitals handoff straight into consultation draft snapshot",
      "Live provider availability & slot scheduling",
    ],
  },
  {
    role: "Administration & Audit",
    route: "/admin/**",
    icon: ShieldCheck,
    accent: "text-purple-600 dark:text-purple-400",
    bg: "bg-purple-500/10",
    summary:
      "Operational visibility across workspace users, consultation throughput, AI telemetry, and a cryptographically linked append-only audit log.",
    capabilities: [
      "Workspace-scoped user provisioning & care-relationship grants",
      "Chained SHA-256 hash verification across system audit_log",
      "Recharts clinical volume, billing & safety alert analytics",
      "Model & speech pipeline configuration controls",
    ],
  },
  {
    role: "Consented Research Analytics",
    route: "/research",
    icon: FlaskConical,
    accent: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10",
    summary:
      "Aggregate cohort metrics restricted strictly to explicitly consented clinical records—enabling clean epidemiological visibility without exposing patient PHI.",
    capabilities: [
      "Consented population counts, age strata & ICD diagnosis trends",
      "Zero raw patient identifier leakage in aggregate exports",
      "Seasonal clinical signal context for OPD differentials",
      "Verified CSV research dataset export",
    ],
  },
];

const PIPELINE_STEPS = [
  {
    num: "01",
    title: "Capture & Queue Intake",
    desc: "Front desk logs triage vitals and queues the encounter, broadcasting updates instantaneously to doctor and patient screens.",
  },
  {
    num: "02",
    title: "Dual-Mode Speech & 3-Agent SSE",
    desc: "Deepgram Nova-3 streams multi-language transcript chunks into incremental Scribe delta extraction, Safety Guard, and Vernacular Translator.",
  },
  {
    num: "03",
    title: "Review, Lock & Revision Diff",
    desc: "Clinicians verify structured entries, search ICD-10-CM codes, inspect Jan Aushadhi generics, and lock fields against subsequent AI edits.",
  },
  {
    num: "04",
    title: "Immutable Seal & QR Verification",
    desc: "Approval writes an immutable trigger-protected emr_versions row, computes a SHA-256 verification hash, and renders a scannable Rx QR footer.",
  },
];

const ARCHITECTURE_PILLARS = [
  {
    icon: Lock,
    title: "PostgreSQL RLS & Trigger Immutability",
    detail:
      "Historical schema invariants (`approved_immutable` trigger + 8-key `validate_clinical_snapshot`) guarantee approved clinical versions can never be silently mutated after sign-off.",
  },
  {
    icon: Database,
    title: "Hybrid Vector + Full-Text Retrieval",
    detail:
      "Supabase `pgvector` HNSW indexes combine with PostgreSQL `tsvector` ranking inside `match_patient_knowledge()` so every chat citation jumps straight to exact PDF pages.",
  },
  {
    icon: QrCode,
    title: "Cryptographic Prescriptions & Audit Chain",
    detail:
      "Every approved consultation receives a chained `audit_log` hash and a zero-PHI public `/verify/[hash]` proof screen validating practitioner, date, and medication count.",
  },
  {
    icon: Layers,
    title: "Resilient Speech & Rural Offline Persistence",
    detail:
      "Ephemeral 60-second Deepgram tokens degrade cleanly to chunked transcription, while IndexedDB draft queues protect rural consultations against intermittent connectivity.",
  },
];

export default function HomePage() {
  return (
    <div className="role-shell min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      {/* ─── Sticky Header ──────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--background)]/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 shrink-0">
            <span className="w-9 h-9 rounded-xl bg-[var(--primary)] flex items-center justify-center shadow-sm">
              <Activity className="w-5 h-5 text-[var(--primary-foreground)]" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-base font-bold tracking-tight text-[var(--foreground)]">
                CLINIQ<span className="text-[var(--primary)]">+</span>
              </span>
              <span className="text-[10px] font-medium text-[var(--foreground-subtle)] tracking-wide">
                CLINICAL INTELLIGENCE OS
              </span>
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[var(--foreground-muted)]">
            <a href="#platform" className="hover:text-[var(--foreground)] transition-colors">
              Platform
            </a>
            <a href="#roles" className="hover:text-[var(--foreground)] transition-colors">
              5-Role Suite
            </a>
            <a href="#pipeline" className="hover:text-[var(--foreground)] transition-colors">
              Clinical Flow
            </a>
            <a href="#architecture" className="hover:text-[var(--foreground)] transition-colors">
              Architecture
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/login"
              className="hidden sm:inline-flex items-center px-3.5 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] transition-colors"
            >
              Demo Sign-In
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold transition-colors shadow-sm"
            >
              <span>Launch App</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* ─── Hero Section ─────────────────────────────────────────────────── */}
        <section id="platform" className="clinical-grid border-b border-[var(--border)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-full border border-[var(--border)] bg-[var(--surface)] text-xs font-medium text-[var(--foreground-muted)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--primary)]" />
                <span>Ambient Hinglish Scribe · Hybrid RAG · QR-Sealed Rx</span>
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-bold tracking-tight leading-[1.08] text-[var(--foreground)]">
                Clinical encounters, turned into{" "}
                <span className="text-[var(--primary)]">verifiable care records.</span>
              </h1>

              <p className="text-base sm:text-lg leading-relaxed text-[var(--foreground-muted)] max-w-xl">
                CliniQ+ unifies live multi-language consultation capture, clinician-locked EMR
                synthesis, DDI & pediatric safety guards, Jan Aushadhi cost optimization, and
                patient Digital Twin tracking on one PostgreSQL-backed platform.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-sm font-semibold transition-colors shadow-sm"
                >
                  <span>Continue with Google or Demo</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <a
                  href="#architecture"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[var(--foreground)] text-sm font-semibold transition-colors"
                >
                  <ShieldCheck className="w-4 h-4 text-[var(--primary)]" />
                  <span>Inspect Security & Stack</span>
                </a>
              </div>

              {/* Technical capability bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--border)]">
                <div>
                  <p className="text-sm font-bold text-[var(--foreground)]">5 Workspaces</p>
                  <p className="text-[11px] text-[var(--foreground-muted)]">Doctor to Research</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[var(--foreground)]">3-Agent SSE</p>
                  <p className="text-[11px] text-[var(--foreground-muted)]">Real-time orchestration</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[var(--foreground)]">SHA-256 Sealed</p>
                  <p className="text-[11px] text-[var(--foreground-muted)]">Immutable EMR versions</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[var(--foreground)]">pgvector + FTS</p>
                  <p className="text-[11px] text-[var(--foreground-muted)]">Cited PDF page jump</p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <LandingShowcase />
            </div>
          </div>
        </section>

        {/* ─── 5-Role Suite Bento Section ───────────────────────────────────── */}
        <section id="roles" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-mono uppercase tracking-wider text-[var(--primary)] font-semibold">
                Complete Multi-Role Platform
              </p>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--foreground)]">
                Built for every person inside a clinic—without simplifying away depth.
              </h2>
            </div>
            <p className="text-sm text-[var(--foreground-muted)] max-w-md">
              Every role below runs against live Supabase tables, server-enforced ownership checks,
              and deterministic synthetic portfolio fixtures.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {ROLE_MODULES.map((item, idx) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.role}
                  className={`rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col justify-between gap-5 hover:border-[var(--primary)]/50 transition-colors ${
                    idx === 0 ? "lg:col-span-2" : ""
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className={`w-10 h-10 rounded-xl ${item.bg} flex items-center justify-center`}>
                        <Icon className={`w-5 h-5 ${item.accent}`} />
                      </div>
                      <span className="text-[11px] font-mono px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background-secondary)] text-[var(--foreground-muted)]">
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
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{cap}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>

        {/* ─── Clinical Pipeline Section ────────────────────────────────────── */}
        <section id="pipeline" className="border-y border-[var(--border)] bg-[var(--background-secondary)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20 space-y-10">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-mono uppercase tracking-wider text-[var(--primary)] font-semibold">
                Deterministic Encounter Lifecycle
              </p>
              <h2 className="text-3xl font-bold tracking-tight text-[var(--foreground)]">
                From live voice capture to tamper-evident medical record.
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {PIPELINE_STEPS.map((step) => (
                <div
                  key={step.num}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
                >
                  <span className="inline-block text-xs font-mono font-bold text-[var(--primary)] px-2 py-0.5 rounded bg-[var(--primary)]/10">
                    STEP {step.num}
                  </span>
                  <h3 className="text-base font-bold text-[var(--foreground)]">{step.title}</h3>
                  <p className="text-xs leading-relaxed text-[var(--foreground-muted)]">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ─── Engineering & Architecture Section ───────────────────────────── */}
        <section id="architecture" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-3">
              <p className="text-xs font-mono uppercase tracking-wider text-[var(--primary)] font-semibold">
                Systems Architecture
              </p>
              <h2 className="text-3xl font-bold tracking-tight text-[var(--foreground)]">
                Strict data invariants, zero key leaks.
              </h2>
              <p className="text-sm leading-relaxed text-[var(--foreground-muted)]">
                All AI inference, Deepgram token minting, authorization resolution, and immutable
                EMR hashing execute strictly on Next.js server routes backed by Supabase PostgreSQL.
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                {["Next.js 16 App Router", "React 19", "TypeScript", "Supabase RLS", "pgvector", "Deepgram Nova-3", "Groq LLM"].map(
                  (tech) => (
                    <span
                      key={tech}
                      className="text-[11px] font-mono px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]"
                    >
                      {tech}
                    </span>
                  )
                )}
              </div>
            </div>

            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {ARCHITECTURE_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.title}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center">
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

        {/* ─── Conversion Banner ────────────────────────────────────────────── */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 lg:pb-24">
          <div className="rounded-2xl border border-[var(--primary)]/30 bg-[var(--surface-elevated)] p-8 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--foreground)]">
                Explore the full platform in under 10 seconds.
              </h2>
              <p className="text-sm text-[var(--foreground-muted)]">
                Sign in with your Google account as a patient, or expand Quick Synthetic Demo Sign-In
                to switch seamlessly across Doctor, Receptionist, Patient, Admin, and Research roles.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-sm font-semibold transition-colors shadow-sm"
              >
                <Users className="w-4 h-4" />
                <span>Open Interactive Workspace</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* ─── Footer ─────────────────────────────────────────────────────────── */}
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
              Educational healthcare product engineering portfolio built with synthetic clinical data.
              Not intended for live emergency medical triage.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--foreground-muted)]">
            <a href="#platform" className="hover:text-[var(--foreground)] transition-colors">
              Overview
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
  );
}
