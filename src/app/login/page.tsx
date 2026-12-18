"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Activity,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  Stethoscope,
  Radio,
  HeartPulse,
  ShieldCheck,
  FlaskConical,
  ArrowLeft,
} from "lucide-react";
import { ThemeToggle } from "@/components/shared/ThemeProvider";
import { announceSessionChange } from "@/lib/client/session-events";
import { verifiedGoogleStartUrl } from "@/lib/client/oauth";

const DEMO_ACCOUNTS = [
  { role: "Doctor", email: "dr.arjun@cliniq.demo", label: "Dr. Arjun Sharma", icon: Stethoscope },
  { role: "Receptionist", email: "reception@cliniq.demo", label: "Front Desk", icon: Radio },
  { role: "Patient", email: "priya.sharma@cliniq.demo", label: "Priya Sharma", icon: HeartPulse },
  { role: "Admin", email: "admin@cliniq.demo", label: "Clinic Admin", icon: ShieldCheck },
  { role: "Researcher", email: "research@cliniq.demo", label: "Research Cohort", icon: FlaskConical },
];

const ROLE_PATHS: Record<string, string> = {
  doctor: "/doctor",
  nurse: "/staff",
  patient: "/patient",
  admin: "/admin",
  research: "/research",
  receptionist: "/receptionist",
};

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(true);
  const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get("oauth_error");
    if (oauthErr) setError(oauthErr);
  }, []);

  async function startGoogle() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/google", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Google sign-in is unavailable.");
      window.location.assign(
        verifiedGoogleStartUrl(body.data?.url, process.env.NEXT_PUBLIC_SUPABASE_URL)
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Google sign-in is unavailable.");
      setLoading(false);
    }
  }

  async function doLogin(e: string, p: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: e, password: p }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error?.message ?? "Sign-in failed. Try again.");
        return;
      }
      const role = data.data?.user?.role;
      if (typeof role !== "string" || !ROLE_PATHS[role]) {
        setError("Sign-in could not be confirmed.");
        return;
      }
      announceSessionChange();
      window.location.assign(ROLE_PATHS[role]);
    } catch {
      setError("Unable to reach sign-in. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="role-shell min-h-screen flex bg-[var(--background)] text-[var(--foreground)] clinical-grid ambient-mesh">
      {/* Left Brand Showcase Panel */}
      <div className="hidden lg:flex flex-col justify-between w-[46%] border-r border-[var(--border)] bg-[var(--sidebar-bg)] p-12 relative overflow-hidden">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--primary)] to-[var(--accent)] flex items-center justify-center text-white shadow-[var(--shadow-sm)]">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-[var(--foreground)]">
                CLINIQ<span className="text-[var(--primary)]">+</span>
              </span>
              <p className="text-[10px] font-mono text-[var(--foreground-subtle)]">CLINICAL OS</p>
            </div>
          </Link>
          <ThemeToggle />
        </div>

        <div className="space-y-6 max-w-md">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[11px] font-mono text-[var(--primary)]">
            Multi-Role Healthcare Platform
          </span>
          <h1 className="text-4xl font-bold tracking-tight text-[var(--foreground)] leading-[1.12]">
            Precision clinical records.{" "}
            <span className="bg-gradient-to-r from-[var(--primary)] to-[var(--accent)] bg-clip-text text-transparent">
              Shared in real time.
            </span>
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] leading-relaxed">
            Access ambient bilingual consultation capture, clinician-locked EMR versions, safety
            guards, Digital Twin timelines, and zero-PHI QR verification inside one coherent system.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2">
            {[
              { label: "Supabase RLS", sub: "Strict ownership" },
              { label: "3-Agent SSE", sub: "Live extraction" },
              { label: "Hybrid RAG", sub: "PDF page jump" },
              { label: "SHA-256 Chain", sub: "Immutable seal" },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
              >
                <p className="text-xs font-semibold text-[var(--foreground)]">{item.label}</p>
                <p className="text-[11px] text-[var(--foreground-muted)]">{item.sub}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-[var(--foreground-subtle)]">
          <span>Educational workspace · Synthetic data only</span>
          <Link href="/" className="inline-flex items-center gap-1 text-[var(--primary)] hover:underline">
            <ArrowLeft className="w-3 h-3" /> Home
          </Link>
        </div>
      </div>

      {/* Right Sign-In Form */}
      <div className="flex-1 flex flex-col justify-center items-center p-6 sm:p-10 relative">
        <div className="w-full max-w-md flex items-center justify-between mb-6 lg:hidden">
          <Link href="/" className="flex items-center gap-2 text-sm font-bold">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[var(--primary)] to-[var(--accent)] flex items-center justify-center text-white">
              <Activity className="w-4 h-4" />
            </span>
            <span>
              CLINIQ<span className="text-[var(--primary)]">+</span>
            </span>
          </Link>
          <ThemeToggle compact />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24 }}
          className="w-full max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 shadow-[var(--shadow-lg)] space-y-5"
        >
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-[var(--foreground)]">
              Sign in to workspace
            </h2>
            <p className="text-xs sm:text-sm text-[var(--foreground-muted)] mt-1">
              {googleEnabled
                ? "Continue with Google for patient portal access or choose a workspace role below."
                : "Sign in with workspace credentials or launch a seeded synthetic role below."}
            </p>
          </div>

          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              doLogin(email, password);
            }}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="email"
                className="text-xs font-semibold text-[var(--foreground-muted)] block mb-1.5"
              >
                Workspace Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
                <input
                  id="email"
                  autoComplete="username"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="dr.arjun@cliniq.demo"
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-[var(--background)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 transition-all"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="text-xs font-semibold text-[var(--foreground-muted)] block mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
                <input
                  id="password"
                  autoComplete="current-password"
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••"
                  className="w-full pl-10 pr-11 py-2.5 text-sm bg-[var(--background)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 transition-all"
                />
                <button
                  type="button"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  aria-pressed={showPw}
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-10 min-h-10 flex items-center justify-center text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                role="alert"
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--critical-bg)] border border-[var(--critical-border)]"
              >
                <AlertCircle className="w-4 h-4 text-[var(--critical)] shrink-0" />
                <p className="text-xs text-[var(--critical)]">{error}</p>
              </motion.div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-sm font-semibold transition-all active:scale-[0.98] disabled:opacity-50 shadow-[var(--shadow-sm)]"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {googleEnabled && (
            <div className="space-y-2.5">
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-[var(--border-subtle)]" />
                </div>
                <div className="relative flex justify-center text-[10px] font-mono uppercase tracking-wider">
                  <span className="bg-[var(--surface)] px-2 text-[var(--foreground-subtle)]">
                    Or instant portal access
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void startGoogle()}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-xl border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-elevated)] text-[var(--foreground)] text-sm font-medium transition-colors disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.06 21.2 7.21 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.5-3.5C18.08 1.19 15.3 0 12 0 7.21 0 3.06 2.8 1.03 6.84l4 3.14c.98-2.94 3.73-5.23 6.97-5.23Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
            </div>
          )}

          {/* Synthetic Demo Switcher */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={() => setShowDemo((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
            >
              <span>Quick Synthetic Demo Roles</span>
              {showDemo ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showDemo && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((acct) => {
                  const Icon = acct.icon;
                  return (
                    <button
                      key={acct.email}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setEmail(acct.email);
                        setPassword("DemoCliniq!2026");
                        void doLogin(acct.email, "DemoCliniq!2026");
                      }}
                      className="flex items-center gap-2.5 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--background)] hover:border-[var(--primary)]/50 hover:bg-[var(--surface-elevated)] text-left transition-all"
                    >
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] shrink-0">
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--foreground)] truncate">
                          {acct.label}
                        </p>
                        <p className="text-[10px] font-mono text-[var(--foreground-subtle)]">
                          {acct.role}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
