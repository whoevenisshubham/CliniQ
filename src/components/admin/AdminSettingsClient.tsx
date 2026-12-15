"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
    Settings, Save, Building2, Globe, Clock, Languages,
    Brain, Mic, Shield, Link2, Bell, MessageSquare,
    Database, Trash2, HardDrive, RefreshCw, Check,
    ChevronRight, AlertTriangle
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

// ─── Settings state ────────────────────────────────────────────────────────────

interface StatusItem {
    id: string;
    label: string;
    description: string;
    status: "Connected and verified" | "Configuration required" | "Not connected" | "Not implemented";
    icon: typeof Shield;
    color: string;
}

interface AdminSettingsClientProps {
    user: { id: string; name: string; email: string; role: string };
}

export function AdminSettingsClient({ user }: AdminSettingsClientProps) {
    const [saved, setSaved] = useState(false);
    const [hospital, setHospital] = useState({
        name: "CliniQ+ Clinical Workspace (Synthetic Demo)",
        address: "Synthetic Demo Facility — Local Preview",
        timezone: "Asia/Kolkata",
        language: "en",
        phone: "Not configured",
        license: "Not configured (Synthetic Demo)",
    });

    const [aiConfig, setAiConfig] = useState({
        groq_model: "openai/gpt-oss-20b",
        temperature: "0.2",
        max_tokens: "2048",
        deepgram_model: "nova-3",
        deepgram_language: "multi",
    });

    const [compliance] = useState<StatusItem[]>([
        { id: "audit_chain", label: "Audit Chain (Append-only)", description: "PostgreSQL append-only audit_log with SHA-256 hash chaining for clinical actions", status: "Connected and verified", icon: Database, color: "text-purple-400" },
        { id: "voice_consent", label: "Voice Consent Metadata", description: "Consultation consent metadata and audio recording workflow", status: "Connected and verified", icon: Mic, color: "text-cyan-400" },
        { id: "abdm", label: "ABDM / ABHA Integration", description: "Ayushman Bharat Digital Mission — ABHA ID verification and health record exchange", status: "Not implemented", icon: Shield, color: "text-amber-400" },
        { id: "hipaa", label: "HIPAA Compliance Certification", description: "Independent HIPAA audit / BAA certification and formal compliance attestation", status: "Not implemented", icon: Shield, color: "text-blue-400" },
        { id: "consent_esign", label: "OTP-based eSign Consent", description: "IT Act-compliant third-party eSign provider integration", status: "Not implemented", icon: Shield, color: "text-amber-400" },
    ]);

    const [integrations] = useState<StatusItem[]>([
        { id: "jan_aushadhi", label: "Jan Aushadhi Reference Catalog", description: "Static BPPI/PMBJP reference pricing catalog (live external price feed not connected)", status: "Configuration required", icon: Link2, color: "text-emerald-400" },
        { id: "insurance", label: "Insurance API", description: "External claims submission to insurance providers", status: "Not connected", icon: Link2, color: "text-blue-400" },
        { id: "pharmacy", label: "Pharmacy Inventory Link", description: "External pharmacy stock check and dispensing integration", status: "Not connected", icon: Link2, color: "text-amber-400" },
        { id: "whatsapp", label: "WhatsApp Notifications", description: "WhatsApp Business API patient reminders and summaries", status: "Not connected", icon: MessageSquare, color: "text-amber-400" },
    ]);

    const [notifications, setNotifications] = useState({
        safety_alerts: true,
        consent_reminders: true,
        billing_summary: false,
        system_health: true,
        weekly_report: true,
    });

    const storageKey = `cliniq_admin_settings:${user.id}`;

    useEffect(() => {
        const timer = setTimeout(() => {
            try {
                const raw = localStorage.getItem(storageKey);
                if (!raw) return;
                const parsed = JSON.parse(raw) as {
                    hospital?: typeof hospital;
                    aiConfig?: typeof aiConfig;
                    notifications?: typeof notifications;
                };
                if (parsed.hospital) setHospital(parsed.hospital);
                if (parsed.aiConfig) setAiConfig(parsed.aiConfig);
                if (parsed.notifications) setNotifications(parsed.notifications);
            } catch {
                /* ignore invalid stored admin settings */
            }
        }, 0);
        return () => clearTimeout(timer);
    }, [storageKey]);

    const handleSave = () => {
        try {
            localStorage.setItem(
                storageKey,
                JSON.stringify({
                    hospital,
                    aiConfig,
                    notifications,
                })
            );
        } catch {
            /* storage unavailable */
        }
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
    };

    return (
        <div className="p-6 space-y-6 max-w-4xl mx-auto">
            {/* Header */}
            <div className="flex items-start justify-between">
                <div>
                    <h1 className="text-xl font-bold text-[var(--foreground)]">Settings</h1>
                    <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
                        Workspace preferences, verified capabilities, and external connection status
                    </p>
                </div>
                <Button size="sm" className="gap-1.5" onClick={handleSave}>
                    {saved ? <><Check className="w-3.5 h-3.5" /> Saved Locally</> : <><Save className="w-3.5 h-3.5" /> Save Local Draft</>}
                </Button>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                <div>
                    <span className="font-semibold">Browser-local preferences only:</span>{" "}
                    Editable facility and notification fields are saved in <code className="font-mono text-[11px]">localStorage</code> for this browser session and are not yet persisted to a server settings table. Active AI/speech model routing and provider credentials are enforced server-side.
                </div>
            </div>

            {/* Hospital Info */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Building2 className="w-4 h-4 text-blue-400" />
                        Hospital Information
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                        <SettingsInput label="Hospital Name" value={hospital.name} onChange={(v) => setHospital({ ...hospital, name: v })} />
                        <SettingsInput label="License Number" value={hospital.license} onChange={(v) => setHospital({ ...hospital, license: v })} />
                        <SettingsInput label="Phone" value={hospital.phone} onChange={(v) => setHospital({ ...hospital, phone: v })} />
                        <div>
                            <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Timezone</label>
                            <select value={hospital.timezone} onChange={(e) => setHospital({ ...hospital, timezone: e.target.value })} className="w-full mt-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50">
                                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                                <option value="UTC">UTC</option>
                                <option value="America/New_York">America/New_York (EST)</option>
                            </select>
                        </div>
                    </div>
                    <div>
                        <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Address</label>
                        <input value={hospital.address} onChange={(e) => setHospital({ ...hospital, address: e.target.value })} className="w-full mt-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50" />
                    </div>
                </CardContent>
            </Card>

            {/* AI Configuration */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Brain className="w-4 h-4 text-purple-400" />
                        AI & Speech Configuration
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">LLM Model (Groq)</label>
                            <select value={aiConfig.groq_model} onChange={(e) => setAiConfig({ ...aiConfig, groq_model: e.target.value })} className="w-full mt-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50">
                                <option value="openai/gpt-oss-20b">OpenAI GPT-OSS 20B (Active Primary)</option>
                                <option value="qwen/qwen3.8-27b">Qwen 3.8 27B (Clinical Fallback)</option>
                                <option value="openai/gpt-oss-120b">OpenAI GPT-OSS 120B</option>
                            </select>
                        </div>
                        <div>
                            <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">STT Model (Deepgram)</label>
                            <select value={aiConfig.deepgram_model} onChange={(e) => setAiConfig({ ...aiConfig, deepgram_model: e.target.value })} className="w-full mt-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50">
                                <option value="nova-3">Nova 3 (Active Multilingual)</option>
                                <option value="nova-2-medical">Nova 2 Medical</option>
                                <option value="whisper-large-v3-turbo">Groq Whisper Large v3 Turbo</option>
                            </select>
                        </div>
                        <SettingsInput label="Temperature" value={aiConfig.temperature} onChange={(v) => setAiConfig({ ...aiConfig, temperature: v })} />
                        <SettingsInput label="Max Tokens" value={aiConfig.max_tokens} onChange={(v) => setAiConfig({ ...aiConfig, max_tokens: v })} />
                    </div>
                </CardContent>
            </Card>

            {/* Compliance & Verification Status */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Shield className="w-4 h-4 text-green-400" />
                        Compliance & Security Capabilities
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                    {compliance.map((item) => {
                        const Icon = item.icon;
                        const badgeVariant = item.status === "Connected and verified" ? "success" : item.status === "Configuration required" ? "warning" : "outline";
                        return (
                            <div key={item.id} className="flex items-center gap-3 p-3 rounded-lg border border-[var(--border)]">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.color.replace("text-", "bg-").replace("-400", "-500/10")}`}>
                                    <Icon className={`w-4 h-4 ${item.color}`} />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-xs font-medium text-[var(--foreground)]">{item.label}</p>
                                    <p className="text-[10px] text-[var(--foreground-subtle)]">{item.description}</p>
                                </div>
                                <Badge variant={badgeVariant} className="text-[9px] shrink-0">{item.status}</Badge>
                            </div>
                        );
                    })}
                </CardContent>
            </Card>

            {/* Integrations */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Link2 className="w-4 h-4 text-blue-400" />
                        External Integrations
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                    {integrations.map((item) => {
                        const Icon = item.icon;
                        const badgeVariant = item.status === "Connected and verified" ? "success" : item.status === "Configuration required" ? "warning" : "outline";
                        return (
                            <div key={item.id} className="flex items-center gap-3 p-3 rounded-lg border border-[var(--border)]">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.color.replace("text-", "bg-").replace("-400", "-500/10")}`}>
                                    <Icon className={`w-4 h-4 ${item.color}`} />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-xs font-medium text-[var(--foreground)]">{item.label}</p>
                                    <p className="text-[10px] text-[var(--foreground-subtle)]">{item.description}</p>
                                </div>
                                <Badge variant={badgeVariant} className="text-[9px] shrink-0">{item.status}</Badge>
                            </div>
                        );
                    })}
                </CardContent>
            </Card>

            {/* Notifications */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Bell className="w-4 h-4 text-amber-400" />
                        Notification Preferences
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="grid grid-cols-2 gap-2">
                        {Object.entries(notifications).map(([key, enabled]) => (
                            <div key={key} className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--border)]">
                                <span className="text-xs text-[var(--foreground-muted)] capitalize">
                                    {key.replace(/_/g, " ")}
                                </span>
                                <ToggleSwitch
                                    enabled={enabled}
                                    onToggle={() => setNotifications((prev) => ({ ...prev, [key]: !enabled }))}
                                />
                            </div>
                        ))}
                    </div>
                </CardContent>
            </Card>

            {/* System Maintenance */}
            <Card className="border-red-500/20">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <HardDrive className="w-4 h-4 text-red-400" />
                        System Maintenance
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <Button variant="outline" size="sm" disabled className="gap-1.5 text-xs opacity-60">
                            <RefreshCw className="w-3.5 h-3.5" /> Clear Cache (Not implemented)
                        </Button>
                        <Button variant="outline" size="sm" disabled className="gap-1.5 text-xs opacity-60">
                            <Database className="w-3.5 h-3.5" /> Backup DB (Managed in Supabase)
                        </Button>
                        <Button variant="outline" size="sm" disabled className="gap-1.5 text-xs text-red-400 border-red-500/30 opacity-60">
                            <Trash2 className="w-3.5 h-3.5" /> Purge Logs (Disabled)
                        </Button>
                    </div>
                    <div className="flex items-start gap-2 mt-3 text-[9px] text-[var(--foreground-subtle)]">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-400" />
                        Purging logs is irreversible. Audit chain entries are exempt and cannot be deleted.
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}

// ─── Helper Components ─────────────────────────────────────────────────────────

function SettingsInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
    return (
        <div>
            <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">{label}</label>
            <input value={value} onChange={(e) => onChange(e.target.value)} className="w-full mt-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50" />
        </div>
    );
}

function ToggleSwitch({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
    return (
        <button
            onClick={onToggle}
            className={`w-10 h-5 rounded-full transition-colors relative shrink-0 ${enabled ? "bg-green-600" : "bg-[var(--surface)]"}`}
        >
            <motion.div
                animate={{ x: enabled ? 20 : 2 }}
                transition={{ duration: 0.15 }}
                className="w-4 h-4 rounded-full bg-white absolute top-0.5"
            />
        </button>
    );
}
