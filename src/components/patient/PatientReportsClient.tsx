"use client";

import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
    FileText, Search, Calendar, ChevronDown, ChevronRight,
    Activity, Pill, TrendingUp, Download, Filter, Heart,
    Thermometer, Droplets, Scale, Loader2, Upload, CheckCircle2, Sparkles
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import Link from "next/link";
import {
    LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
    ResponsiveContainer, Area, AreaChart
} from "recharts";

// ─── Types ──────────────────────────────────────────────────────────────────
interface ConsultationReport {
    id: string;
    date: string;
    doctor: string;
    department: string;
    type: string;
    diagnosis: string[];
    icd_codes: string[];
    chief_complaint: string;
    vitals: { bp: string; hr: number; temp: number; spo2: number; weight: number };
    medications: string[];
    lab_tests: string[];
    summary: string;
    status: "completed" | "active" | "draft";
    emr_version_id?: string | null;
    verification_hash?: string | null;
}

interface HealthTrendPoint {
    month: string;
    bp_systolic: number;
    bp_diastolic: number;
    blood_sugar: number;
    weight: number;
}

interface PatientReportsClientProps {
    user: { id: string; name: string; email: string; role: string };
}

export function PatientReportsClient({ user }: PatientReportsClientProps) {
    const [consultations, setConsultations] = useState<ConsultationReport[]>([]);
    const [healthTrends, setHealthTrends] = useState<HealthTrendPoint[]>([]);
    const [uploadedDocs, setUploadedDocs] = useState<Array<{ id: string; title: string; status: string; created_at: string }>>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState("");
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [activeChart, setActiveChart] = useState<"bp" | "sugar" | "weight">("bp");
    const [uploadTitle, setUploadTitle] = useState("");
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [uploadStage, setUploadStage] = useState<"idle" | "uploading" | "parsing" | "indexed" | "error">("idle");
    const [uploadMessage, setUploadMessage] = useState<string | null>(null);

    useEffect(() => {
        async function fetchData() {
            try {
                const [res, docsRes] = await Promise.all([
                    fetch(`/api/patients/${user.id}/consultations`, { cache: "no-store" }),
                    fetch("/api/documents", { cache: "no-store" }).catch(() => null),
                ]);
                if (docsRes && docsRes.ok) {
                    const docsJson = (await docsRes.json()) as {
                        data?: { documents?: Array<{ id: string; title: string; status: string; created_at: string }> };
                        documents?: Array<{ id: string; title: string; status: string; created_at: string }>;
                    };
                    setUploadedDocs(docsJson.data?.documents ?? docsJson.documents ?? []);
                }
                const data = await res.json();
                if (data.consultations?.length > 0) {
                    const mapped: ConsultationReport[] = data.consultations.map((c: Record<string, unknown>) => {
                        const latestVer = Array.isArray(c.emr_versions) && c.emr_versions.length > 0
                            ? (c.emr_versions[0] as { id?: string; verification_hash?: string | null; snapshot?: Record<string, unknown> })
                            : null;
                        const emr = Array.isArray(c.emr_entries) && c.emr_entries.length > 0
                            ? c.emr_entries[0]
                            : (latestVer?.snapshot ?? null);
                        const doctor = c.doctor as { name?: string; department?: string } | null;
                        const vitalsArr = Array.isArray(emr?.vitals) ? emr.vitals as Array<{ name: string; value: number }> : [];
                        const vitalsMap: Record<string, number> = !Array.isArray(emr?.vitals) && emr?.vitals
                            ? (emr.vitals as Record<string, number>)
                            : Object.fromEntries(vitalsArr.map((v) => [v.name, v.value]));
                        const meds = (emr?.medications ?? []) as Array<{ name: string; dose?: string; dosage?: string; frequency?: string }>;
                        return {
                            id: c.id as string,
                            date: new Date(c.started_at as string).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" }),
                            doctor: doctor?.name ?? "Doctor",
                            department: doctor?.department ?? "",
                            type: (c.consultation_type ?? c.type ?? "general") as string,
                            diagnosis: (emr?.diagnosis ?? []) as string[],
                            icd_codes: ((emr?.icd_codes ?? []) as Array<{ code: string }>).map((ic) => ic.code),
                            chief_complaint: (emr?.chief_complaint ?? c.chief_complaint ?? "") as string,
                            vitals: {
                                bp: `${vitalsMap.bp_systolic ?? "-"}/${vitalsMap.bp_diastolic ?? "-"}`,
                                hr: vitalsMap.heart_rate ?? 0,
                                temp: vitalsMap.temperature ?? 0,
                                spo2: vitalsMap.spo2 ?? 0,
                                weight: vitalsMap.weight ?? 0,
                            },
                            medications: meds.map((m) => `${m.name} ${m.dose ?? m.dosage ?? ""} — ${m.frequency ?? ""}`),
                            lab_tests: (emr?.lab_tests_ordered ?? []) as string[],
                            summary: (emr?.clinical_summary ?? emr?.physical_examination ?? "") as string,
                            status: (c.status ?? "completed") as "completed" | "active" | "draft",
                            emr_version_id: latestVer?.id ?? null,
                            verification_hash: latestVer?.verification_hash ?? null,
                        };
                    });
                    setConsultations(mapped);
                    const trends: HealthTrendPoint[] = mapped
                        .map((m) => {
                            const [sys, dia] = m.vitals.bp.split("/").map((n) => Number(n) || 0);
                            return {
                                month: m.date,
                                bp_systolic: sys,
                                bp_diastolic: dia,
                                blood_sugar: 0,
                                weight: m.vitals.weight || 0,
                            };
                        })
                        .filter((t) => t.bp_systolic > 0 || t.weight > 0)
                        .reverse();
                    setHealthTrends(trends);
                } else {
                    setConsultations([]);
                    setHealthTrends([]);
                }
            } catch {
                setConsultations([]);
            } finally {
                setLoading(false);
            }
        }
        fetchData();
    }, [user.id]);

    const filtered = consultations.filter(
        (c) =>
            c.diagnosis.some((d) => d.toLowerCase().includes(searchQuery.toLowerCase())) ||
            c.doctor.toLowerCase().includes(searchQuery.toLowerCase()) ||
            c.chief_complaint.toLowerCase().includes(searchQuery.toLowerCase())
    );

    return (
        <div className="p-6 space-y-6 max-w-5xl mx-auto">
            {/* Header */}
            <div>
                <h1 className="text-xl font-bold text-[var(--foreground)]">My Reports</h1>
                <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
                    Consultation history, lab results, and health trends
                </p>
            </div>

            {/* Health Trends */}
            <Card className="border-blue-500/20">
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <CardTitle className="flex items-center gap-2">
                            <TrendingUp className="w-4 h-4 text-blue-400" />
                            Health Trends
                        </CardTitle>
                        <div className="flex gap-1">
                            {([
                                { key: "bp", label: "Blood Pressure", icon: Heart },
                                { key: "sugar", label: "Blood Sugar", icon: Droplets },
                                { key: "weight", label: "Weight", icon: Scale },
                            ] as const).map((t) => (
                                <Button
                                    key={t.key}
                                    variant={activeChart === t.key ? "default" : "ghost"}
                                    size="sm"
                                    className="text-[10px] h-7 px-2 gap-1"
                                    onClick={() => setActiveChart(t.key)}
                                >
                                    <t.icon className="w-3 h-3" />
                                    {t.label}
                                </Button>
                            ))}
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <div className="h-48">
                        <ResponsiveContainer width="100%" height="100%">
                            {activeChart === "bp" ? (
                                <AreaChart data={healthTrends}>
                                    <defs>
                                        <linearGradient id="bpGrad" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#ef4444" stopOpacity={0.15} />
                                            <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                                    <XAxis dataKey="month" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                                    <YAxis tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} domain={[70, 160]} />
                                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                                    <Area type="monotone" dataKey="bp_systolic" stroke="#ef4444" fill="url(#bpGrad)" strokeWidth={2} name="Systolic" />
                                    <Line type="monotone" dataKey="bp_diastolic" stroke="#f97316" strokeWidth={2} dot={{ r: 3 }} name="Diastolic" />
                                </AreaChart>
                            ) : activeChart === "sugar" ? (
                                <AreaChart data={healthTrends}>
                                    <defs>
                                        <linearGradient id="sugarGrad" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.15} />
                                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                                    <XAxis dataKey="month" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                                    <YAxis tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                                    <Area type="monotone" dataKey="blood_sugar" stroke="#3b82f6" fill="url(#sugarGrad)" strokeWidth={2} name="Fasting Glucose (mg/dL)" />
                                </AreaChart>
                            ) : (
                                <LineChart data={healthTrends}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                                    <XAxis dataKey="month" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                                    <YAxis tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} domain={[65, 75]} />
                                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                                    <Line type="monotone" dataKey="weight" stroke="#22c55e" strokeWidth={2} dot={{ r: 4, fill: "#22c55e" }} name="Weight (kg)" />
                                </LineChart>
                            )}
                        </ResponsiveContainer>
                    </div>
                </CardContent>
            </Card>

            {/* Search */}
            <div className="flex items-center gap-3">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search by diagnosis, doctor, or complaint..."
                        className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg pl-9 pr-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500/50 transition-colors"
                    />
                </div>
                <Badge variant="secondary" className="text-[10px]">
                    {filtered.length} report{filtered.length !== 1 ? "s" : ""}
                </Badge>
            </div>

            {/* Consultation list */}
            <div className="space-y-3">
                {filtered.map((c, i) => {
                    const isExpanded = expandedId === c.id;
                    return (
                        <motion.div
                            key={c.id}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.05 }}
                        >
                            <Card className={`transition-colors ${isExpanded ? "border-blue-500/30" : ""}`}>
                                <button
                                    onClick={() => setExpandedId(isExpanded ? null : c.id)}
                                    className="w-full text-left"
                                >
                                    <CardContent className="p-4">
                                        <div className="flex items-center gap-3">
                                            <div className="w-9 h-9 rounded-lg bg-blue-500/10 flex items-center justify-center shrink-0">
                                                <FileText className="w-4 h-4 text-blue-400" />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <p className="text-xs font-semibold text-[var(--foreground)] truncate">
                                                        {c.diagnosis.join(", ")}
                                                    </p>
                                                    {c.icd_codes.map((code) => (
                                                        <Badge key={code} variant="secondary" className="text-[8px] shrink-0">
                                                            {code}
                                                        </Badge>
                                                    ))}
                                                </div>
                                                <p className="text-[10px] text-[var(--foreground-subtle)] mt-0.5">
                                                    {c.doctor} · {c.department} · {c.date}
                                                </p>
                                            </div>
                                            <Badge variant={c.type === "followup" ? "default" : "secondary"} className="text-[9px] shrink-0">
                                                {c.type}
                                            </Badge>
                                            {isExpanded ? (
                                                <ChevronDown className="w-4 h-4 text-[var(--foreground-subtle)]" />
                                            ) : (
                                                <ChevronRight className="w-4 h-4 text-[var(--foreground-subtle)]" />
                                            )}
                                        </div>
                                    </CardContent>
                                </button>

                                {isExpanded && (
                                    <motion.div
                                        initial={{ opacity: 0, height: 0 }}
                                        animate={{ opacity: 1, height: "auto" }}
                                        className="border-t border-[var(--border)]"
                                    >
                                        <CardContent className="p-4 space-y-4">
                                            {/* Chief complaint */}
                                            <div>
                                                <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1">Chief Complaint</p>
                                                <p className="text-xs text-[var(--foreground)]">{c.chief_complaint}</p>
                                            </div>

                                            {/* Vitals grid */}
                                            <div>
                                                <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-2">Vitals</p>
                                                <div className="grid grid-cols-5 gap-2">
                                                    {[
                                                        { label: "BP", value: c.vitals.bp, icon: Heart, color: "text-red-400" },
                                                        { label: "HR", value: `${c.vitals.hr} bpm`, icon: Activity, color: "text-green-400" },
                                                        { label: "Temp", value: `${c.vitals.temp}°F`, icon: Thermometer, color: "text-amber-400" },
                                                        { label: "SpO2", value: `${c.vitals.spo2}%`, icon: Droplets, color: "text-blue-400" },
                                                        { label: "Weight", value: `${c.vitals.weight} kg`, icon: Scale, color: "text-purple-400" },
                                                    ].map((v) => (
                                                        <div key={v.label} className="bg-[var(--surface)] rounded-lg p-2 text-center">
                                                            <v.icon className={`w-3 h-3 mx-auto ${v.color}`} />
                                                            <p className="text-[10px] text-[var(--foreground-subtle)] mt-1">{v.label}</p>
                                                            <p className="text-xs font-semibold text-[var(--foreground)]">{v.value}</p>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-4">
                                                {/* Medications */}
                                                <div>
                                                    <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1">Medications</p>
                                                    {c.medications.map((m, i) => (
                                                        <div key={i} className="flex items-center gap-2 py-1">
                                                            <Pill className="w-3 h-3 text-green-400 shrink-0" />
                                                            <span className="text-xs text-[var(--foreground)]">{m}</span>
                                                        </div>
                                                    ))}
                                                </div>

                                                {/* Lab Tests */}
                                                <div>
                                                    <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1">Lab Results</p>
                                                    {c.lab_tests.map((t, i) => (
                                                        <div key={i} className="flex items-center gap-2 py-1">
                                                            <Activity className="w-3 h-3 text-blue-400 shrink-0" />
                                                            <span className="text-xs text-[var(--foreground)]">{t}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>

                                            {/* Summary */}
                                            <div className="bg-blue-500/5 border border-blue-500/15 rounded-lg p-3">
                                                <p className="text-[10px] text-blue-400 uppercase tracking-wider mb-1">Clinical Summary</p>
                                                <p className="text-xs text-[var(--foreground-muted)] leading-relaxed">{c.summary}</p>
                                            </div>

                                            <div className="flex flex-wrap items-center gap-2">
                                                {c.emr_version_id && (
                                                    <a
                                                        href={`/api/clinical/approved/${c.emr_version_id}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-xs font-medium text-[var(--foreground)] transition-colors"
                                                    >
                                                        <Download className="w-3 h-3" /> Download Report / QR PDF
                                                    </a>
                                                )}
                                                {c.verification_hash && (
                                                    <a
                                                        href={`/verify/${c.verification_hash}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                                                    >
                                                        Verify QR Seal
                                                    </a>
                                                )}
                                            </div>
                                        </CardContent>
                                    </motion.div>
                                )}
                            </Card>
                        </motion.div>
                    );
                })}
            </div>

            {/* V2 Private Uploaded Documents & Live RAG Indexing */}
            <Card className="border-[var(--border)]">
                <CardHeader className="pb-2">
                    <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2">
                            <FileText className="w-4 h-4 text-blue-400" />
                            Uploaded Reports &amp; AI RAG Indexing ({uploadedDocs.length})
                        </span>
                        <div className="flex items-center gap-2">
                            <Link
                                href="/patient/chat"
                                className="inline-flex items-center gap-1 rounded-lg px-2.5 h-7 text-xs font-medium text-blue-600 dark:text-blue-300 hover:bg-blue-500/10 transition-colors"
                            >
                                <Sparkles className="w-3 h-3" /> Ask AI Assistant
                            </Link>
                            <Link
                                href="/records"
                                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] px-2.5 h-7 text-xs font-medium text-[var(--foreground)] transition-colors"
                            >
                                Manage Access Grants
                            </Link>
                        </div>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    {/* Self-service upload form */}
                    <form
                        onSubmit={async (e) => {
                            e.preventDefault();
                            if (!uploadFile || !uploadTitle.trim()) return;
                            setUploadStage("uploading");
                            setUploadMessage(null);
                            try {
                                const fd = new FormData();
                                fd.set("title", uploadTitle.trim());
                                fd.set("file", uploadFile);
                                setUploadStage("parsing");
                                const res = await fetch("/api/documents", {
                                    method: "POST",
                                    headers: { "idempotency-key": crypto.randomUUID() },
                                    body: fd,
                                });
                                const json = (await res.json()) as { document_id?: string; error?: { message?: string } };
                                if (!res.ok) throw new Error(json.error?.message || `Upload failed (${res.status})`);
                                setUploadStage("indexed");
                                setUploadMessage("Report uploaded & indexed for AI Health Chat.");
                                setUploadTitle("");
                                setUploadFile(null);
                                const docsRes = await fetch("/api/documents", { cache: "no-store" });
                                if (docsRes.ok) {
                                    const docsJson = (await docsRes.json()) as {
                                        data?: { documents?: Array<{ id: string; title: string; status: string; created_at: string }> };
                                        documents?: Array<{ id: string; title: string; status: string; created_at: string }>;
                                    };
                                    setUploadedDocs(docsJson.data?.documents ?? docsJson.documents ?? []);
                                }
                            } catch (err) {
                                setUploadStage("error");
                                setUploadMessage(err instanceof Error ? err.message : "Could not upload document.");
                            }
                        }}
                        className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--background-secondary)]/50 p-3.5 space-y-2.5"
                    >
                        <div className="flex flex-wrap items-center gap-2">
                            <input
                                type="text"
                                value={uploadTitle}
                                onChange={(e) => setUploadTitle(e.target.value)}
                                placeholder="Report title (e.g., Thyroid Panel Dec 2026)"
                                maxLength={160}
                                required
                                className="flex-1 min-w-[180px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500"
                            />
                            <input
                                type="file"
                                accept=".pdf,.txt,.png,.jpg,.jpeg,application/pdf,text/plain,image/png,image/jpeg"
                                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                                required
                                className="text-[11px] text-[var(--foreground-muted)] file:mr-2 file:rounded-md file:border-0 file:bg-blue-500/15 file:px-2.5 file:py-1 file:text-[11px] file:font-medium file:text-blue-600 dark:file:text-blue-300"
                            />
                            <Button
                                type="submit"
                                size="sm"
                                disabled={!uploadFile || !uploadTitle.trim() || uploadStage === "uploading" || uploadStage === "parsing"}
                                className="gap-1.5 text-xs h-8"
                            >
                                {uploadStage === "uploading" || uploadStage === "parsing" ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                    <Upload className="w-3.5 h-3.5" />
                                )}
                                Upload &amp; Index
                            </Button>
                        </div>

                        {uploadStage !== "idle" && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1">
                                <Badge variant={uploadStage === "error" ? "destructive" : uploadStage === "indexed" ? "success" : "secondary"} className="text-[10px]">
                                    {uploadStage === "uploading"
                                        ? "1/3 Uploading encrypted bytes…"
                                        : uploadStage === "parsing"
                                        ? "2/3 Parsing & indexing chunks…"
                                        : uploadStage === "indexed"
                                        ? "3/3 Indexed for RAG Citations"
                                        : "Upload Issue"}
                                </Badge>
                                {uploadMessage && (
                                    <span className={uploadStage === "error" ? "text-red-400" : "text-emerald-600 dark:text-emerald-300"}>
                                        {uploadMessage}
                                    </span>
                                )}
                                {uploadStage === "indexed" && (
                                    <Link href="/patient/chat" className="text-blue-500 dark:text-blue-300 underline font-medium inline-flex items-center gap-1">
                                        <CheckCircle2 className="w-3 h-3" /> Query in AI Chat
                                    </Link>
                                )}
                            </div>
                        )}
                    </form>

                    {uploadedDocs.length === 0 ? (
                        <p className="text-xs text-[var(--foreground-subtle)] py-2">
                            No external PDFs or lab reports uploaded yet.
                        </p>
                    ) : (
                        uploadedDocs.slice(0, 8).map((doc) => (
                            <div
                                key={doc.id}
                                className="flex items-center justify-between px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] text-xs"
                            >
                                <span className="font-medium text-[var(--foreground)] truncate">{doc.title}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                    <Badge variant="outline" className="text-[10px] capitalize">
                                        {doc.status}
                                    </Badge>
                                    <span className="text-[10px] text-[var(--foreground-subtle)]">
                                        {new Date(doc.created_at).toLocaleDateString("en-IN")}
                                    </span>
                                </div>
                            </div>
                        ))
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
