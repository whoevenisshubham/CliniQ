"use client";

import { ThemeToggle } from "@/components/shared/ThemeProvider";
import {announceSessionChange} from '@/lib/client/session-events';
import {verifiedGoogleStartUrl} from '@/lib/client/oauth';
import React, { useState } from "react";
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
} from "lucide-react";

const DEMO_ACCOUNTS = [
  { role: "Doctor", email: "dr.arjun@cliniq.demo", label: "Dr. Arjun Sharma" },
  { role: "Receptionist", email: "reception@cliniq.demo", label: "Front Desk" },
  { role: "Patient", email: "priya.sharma@cliniq.demo", label: "Priya Sharma" },
  { role: "Admin", email: "admin@cliniq.demo", label: "Clinic Admin" },
  { role: "Researcher", email: "research@cliniq.demo", label: "Research Cohort" },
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
  const [showDemo, setShowDemo] = useState(false);
  const googleEnabled=process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED==='true';
  async function startGoogle(){
    if(loading)return;setLoading(true);setError(null);
    try{const response=await fetch('/api/auth/google',{method:'POST'});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||'Google sign-in is unavailable.');window.location.assign(verifiedGoogleStartUrl(body.data?.url,process.env.NEXT_PUBLIC_SUPABASE_URL));}
    catch(e){setError(e instanceof Error?e.message:'Google sign-in is unavailable.');setLoading(false);}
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
      // A new document clears the previous actor's in-memory editor/capture state.
      announceSessionChange();
      window.location.assign(ROLE_PATHS[role]);
    } catch {
      setError("Unable to reach sign-in. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex clinical-grid">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="hidden lg:flex flex-col justify-between w-[45%] bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] p-12">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--primary)] flex items-center justify-center">
            <Activity className="w-5 h-5 text-[var(--primary-foreground)]" />
          </div>
          <span className="text-lg font-bold text-[var(--foreground)]">
            CLINIQ<span className="text-[var(--primary)]">+</span>
          </span>
        </div>
        <div className="space-y-5">
          <h1 className="text-4xl font-bold text-[var(--foreground)] leading-tight">
            Your records.
            <br />
            <span className="text-[var(--primary)]">Your context.</span>
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] leading-relaxed max-w-xs">
            Private records and source text for your next care conversation.
            Clinical features are still being built and verified.
          </p>
        </div>
        <p className="text-xs text-[var(--foreground-subtle)]">
          Educational workspace · Synthetic data only
        </p>
      </div>

      <div className="flex-1 flex items-center justify-center p-8">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-sm"
        >
          <h2 className="text-2xl font-bold text-[var(--foreground)] mb-1">
            Sign in
          </h2>
          <p className="text-sm text-[var(--foreground-muted)] mb-6">
            Access your clinical workspace
          </p>

          <div className="mb-5 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            <p className="text-xs leading-relaxed text-[var(--foreground-muted)]">
              {googleEnabled?'Google opens an empty patient workspace. Existing history is not linked by matching email.':'Use an explicitly provisioned workspace account. Public sign-up and shared demo credentials are unavailable.'}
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
                className="text-xs font-medium text-[var(--foreground-muted)] block mb-1.5"
              >
                Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
                <input
                  id="email"
                  autoComplete="username"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="doctor@hospital.com"
                  className="w-full pl-10 pr-4 py-2.5 text-base bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 transition-colors"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="password"
                className="text-xs font-medium text-[var(--foreground-muted)] block mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
                <input
                  id="password"
                  autoComplete="current-password"
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 text-base bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 transition-colors"
                />
                <button
                  type="button"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  aria-pressed={showPw}
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-11 min-h-11 flex items-center justify-center text-[var(--foreground-muted)]"
                >
                  {showPw ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
            {error && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                role="alert"
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-red-500/10 border border-red-500/20"
              >
                <AlertCircle className="w-4 h-4 text-[var(--critical)] shrink-0" />
                <p className="text-xs text-[var(--critical)]">{error}</p>
              </motion.div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-base font-medium transition-colors disabled:opacity-50"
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
          {googleEnabled&&<button type="button" className="secondary-button w-full mt-4" disabled={loading} onClick={()=>void startGoogle()}>Continue with Google</button>}

          <div className="mt-6 border-t border-[var(--border)] pt-4">
            <button
              type="button"
              onClick={() => setShowDemo((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
            >
              <span>Quick Synthetic Demo Sign-In</span>
              {showDemo ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {showDemo && (
              <div className="mt-3 space-y-1.5">
                <p className="text-[11px] text-[var(--foreground-subtle)] mb-2">
                  Synthetic seeded accounts (requires <code className="font-mono">npm run seed:demo</code>):
                </p>
                {DEMO_ACCOUNTS.map((acct) => (
                  <button
                    key={acct.email}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setEmail(acct.email);
                      setPassword("DemoCliniq!2026");
                      void doLogin(acct.email, "DemoCliniq!2026");
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-left text-xs transition-colors"
                  >
                    <span className="font-medium text-[var(--foreground)]">{acct.label}</span>
                    <span className="text-[10px] font-mono text-[var(--foreground-subtle)]">{acct.role}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
