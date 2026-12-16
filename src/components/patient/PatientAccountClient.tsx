"use client";

import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
    User, Mail, Phone, Shield, Heart, Globe, Users,
    Edit3, Save, X, AlertCircle, Fingerprint, MapPin,
    Languages, Bell, Lock, ChevronRight
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { DemoSessionPanel } from "@/components/shared/DemoSessionPanel";

interface PatientAccountClientProps {
    user: { id: string; name: string; email: string; role: string };
}

export function PatientAccountClient({ user }: PatientAccountClientProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState<string | null>(null);
    const [profile, setProfile] = useState({
        name: user.name,
        email: user.email,
        phone: "",
        dob: "",
        gender: "Other",
        blood_group: "",
        abha_id: "",
        address: "",
        allergies: [] as string[],
        chronic_conditions: [] as string[],
        emergency_contact: { name: "", relation: "", phone: "" },
        language_pref: "en" as "en" | "hi" | "hinglish",
    });
    const [consents, setConsents] = useState<Array<{ id: string; purpose: string; description: string; enabled: boolean }>>([]);
    const [family, setFamily] = useState<Array<{ name: string; relation: string; age: number; conditions: string[] }>>([]);

    useEffect(() => {
        async function fetchData() {
            try {
                const res = await fetch(`/api/patients/${user.id}/profile`, { cache: "no-store" });
                const data = await res.json();
                if (data.profile) {
                    const p = data.profile;
                    const ec =
                        typeof p.emergency_contact === "string"
                            ? { name: p.emergency_contact, relation: "Emergency Contact", phone: "" }
                            : (p.emergency_contact ?? { name: "", relation: "", phone: "" });
                    setProfile({
                        name: p.name ?? user.name,
                        email: p.email ?? user.email ?? "",
                        phone: p.phone ?? "",
                        dob: p.dob ?? "",
                        gender: p.gender === 'F' ? 'Female' : p.gender === 'M' ? 'Male' : (p.gender ?? 'Other'),
                        blood_group: p.blood_group ?? "",
                        abha_id: p.abha_id ?? "",
                        address: p.address ?? "",
                        allergies: Array.isArray(p.allergies) ? p.allergies : [],
                        chronic_conditions: Array.isArray(p.chronic_conditions) ? p.chronic_conditions : [],
                        emergency_contact: ec,
                        language_pref: (p.language_pref ?? 'en') as 'en' | 'hi' | 'hinglish',
                    });
                    if (p.family_history && Array.isArray(p.family_history)) {
                        setFamily(p.family_history);
                    }
                }
                if (Array.isArray(data.consents)) {
                    setConsents(data.consents.map((c: Record<string, unknown>) => ({
                        id: c.id as string,
                        purpose: c.purpose as string,
                        description: (c.description ?? '') as string,
                        enabled: Boolean(c.enabled),
                    })));
                }
            } catch { /* non-fatal */ }
        }
        fetchData();
    }, [user.id, user.email]);

    const handleSaveProfile = async () => {
        if (!isEditing) {
            setSaveMessage(null);
            setIsEditing(true);
            return;
        }
        setSaving(true);
        setSaveMessage(null);
        try {
            const genderCode: "M" | "F" | "Other" =
                profile.gender === "Male" ? "M" : profile.gender === "Female" ? "F" : "Other";
            const res = await fetch(`/api/patients/${user.id}/profile`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: profile.name.trim() || user.name,
                    phone: profile.phone.trim() || null,
                    dob: profile.dob.trim() || null,
                    gender: genderCode,
                    blood_group: profile.blood_group.trim() || null,
                    address: profile.address.trim() || null,
                    language_pref: profile.language_pref,
                }),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.error?.message || "Failed to update profile");
            }
            setIsEditing(false);
            setSaveMessage("Profile saved");
            setTimeout(() => setSaveMessage(null), 2500);
        } catch (err) {
            setSaveMessage(err instanceof Error ? err.message : "Could not save profile");
        } finally {
            setSaving(false);
        }
    };

    const handleLanguageChange = async (lang: "en" | "hi" | "hinglish") => {
        setProfile((prev) => ({ ...prev, language_pref: lang }));
        try {
            await fetch(`/api/patients/${user.id}/profile`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ language_pref: lang }),
            });
            setSaveMessage("Language preference updated");
            setTimeout(() => setSaveMessage(null), 2000);
        } catch { /* non-fatal */ }
    };

    const toggleConsent = async (id: string) => {
        const current = consents.find((c) => c.id === id);
        if (!current) return;
        const nextEnabled = !current.enabled;
        setConsents((prev) =>
            prev.map((c) => (c.id === id ? { ...c, enabled: nextEnabled } : c))
        );
        try {
            const res = await fetch(`/api/patients/${user.id}/profile`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ consent_update: { id, enabled: nextEnabled } }),
            });
            if (!res.ok) throw new Error("Failed");
        } catch {
            setConsents((prev) =>
                prev.map((c) => (c.id === id ? { ...c, enabled: current.enabled } : c))
            );
        }
    };

    return (
        <div className="p-6 space-y-6 max-w-4xl mx-auto">
            {/* Header */}
            <div className="flex items-start justify-between">
                <div>
                    <h1 className="text-xl font-bold text-[var(--foreground)]">My Account</h1>
                    <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
                        Profile, family health, and privacy settings
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    {saveMessage && (
                        <Badge variant="secondary" className="text-[10px]">
                            {saveMessage}
                        </Badge>
                    )}
                    <Button
                        variant={isEditing ? "default" : "outline"}
                        size="sm"
                        disabled={saving}
                        className="gap-1.5"
                        onClick={() => void handleSaveProfile()}
                    >
                        {isEditing ? (
                            <>
                                <Save className="w-3.5 h-3.5" /> {saving ? "Saving..." : "Save Changes"}
                            </>
                        ) : (
                            <>
                                <Edit3 className="w-3.5 h-3.5" /> Edit Profile
                            </>
                        )}
                    </Button>
                </div>
            </div>

            {/* Profile Card */}
            <Card className="border-blue-500/20">
                <CardContent className="p-5">
                    <div className="flex items-start gap-4">
                        <div className="w-16 h-16 rounded-xl bg-gradient-to-br from-blue-500/20 to-purple-500/20 flex items-center justify-center border border-blue-500/20 shrink-0">
                            <User className="w-7 h-7 text-blue-400" />
                        </div>
                        <div className="flex-1 space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Full Name</label>
                                    {isEditing ? (
                                        <input
                                            value={profile.name}
                                            onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50 mt-0.5"
                                        />
                                    ) : (
                                        <p className="text-xs font-semibold text-[var(--foreground)] mt-0.5">{profile.name}</p>
                                    )}
                                </div>
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">ABHA ID</label>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                        <Fingerprint className="w-3 h-3 text-blue-400" />
                                        <p className="text-xs font-mono text-blue-400">{profile.abha_id}</p>
                                    </div>
                                </div>
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider flex items-center gap-1">
                                        <Mail className="w-3 h-3" /> Email
                                    </label>
                                    <p className="text-xs text-[var(--foreground)] mt-0.5">{profile.email}</p>
                                </div>
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider flex items-center gap-1">
                                        <Phone className="w-3 h-3" /> Phone
                                    </label>
                                    {isEditing ? (
                                        <input
                                            value={profile.phone}
                                            onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-blue-500/50 mt-0.5"
                                        />
                                    ) : (
                                        <p className="text-xs text-[var(--foreground)] mt-0.5">{profile.phone}</p>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Date of Birth</label>
                                    {isEditing ? (
                                        <input
                                            type="date"
                                            value={profile.dob}
                                            onChange={(e) => setProfile({ ...profile, dob: e.target.value })}
                                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-2 py-1 text-xs text-[var(--foreground)] mt-0.5"
                                        />
                                    ) : (
                                        <p className="text-xs text-[var(--foreground)] mt-0.5">
                                            {profile.dob ? new Date(profile.dob).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "Not set"}
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Gender</label>
                                    {isEditing ? (
                                        <select
                                            value={profile.gender}
                                            onChange={(e) => setProfile({ ...profile, gender: e.target.value })}
                                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-2 py-1 text-xs text-[var(--foreground)] mt-0.5"
                                        >
                                            <option value="Male">Male</option>
                                            <option value="Female">Female</option>
                                            <option value="Other">Other</option>
                                        </select>
                                    ) : (
                                        <p className="text-xs text-[var(--foreground)] mt-0.5">{profile.gender}</p>
                                    )}
                                </div>
                                <div>
                                    <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider">Blood Group</label>
                                    {isEditing ? (
                                        <input
                                            value={profile.blood_group}
                                            onChange={(e) => setProfile({ ...profile, blood_group: e.target.value })}
                                            placeholder="e.g. O+"
                                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-2 py-1 text-xs text-[var(--foreground)] mt-0.5"
                                        />
                                    ) : (
                                        <p className="text-xs font-bold text-red-400 mt-0.5">{profile.blood_group || "Not set"}</p>
                                    )}
                                </div>
                            </div>

                            <div>
                                <label className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider flex items-center gap-1">
                                    <MapPin className="w-3 h-3" /> Address
                                </label>
                                {isEditing ? (
                                    <input
                                        value={profile.address}
                                        onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                                        placeholder="Residential address"
                                        className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--foreground)] mt-0.5"
                                    />
                                ) : (
                                    <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{profile.address || "Not provided"}</p>
                                )}
                            </div>
                        </div>
                    </div>
                </CardContent>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Allergies & Conditions */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 text-red-400" />
                            Allergies & Conditions
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div>
                            <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1.5">Known Allergies</p>
                            <div className="flex flex-wrap gap-1.5">
                                {profile.allergies.map((a) => (
                                    <Badge key={a} variant="destructive" className="text-[10px]">{a}</Badge>
                                ))}
                            </div>
                        </div>
                        <Separator />
                        <div>
                            <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1.5">Chronic Conditions</p>
                            <div className="flex flex-wrap gap-1.5">
                                {profile.chronic_conditions.map((c) => (
                                    <Badge key={c} variant="warning" className="text-[10px]">{c}</Badge>
                                ))}
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Emergency Contact */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Phone className="w-4 h-4 text-green-400" />
                            Emergency Contact
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="flex items-center gap-3 p-3 rounded-lg bg-[var(--surface-elevated)]">
                            <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                                <User className="w-4 h-4 text-green-400" />
                            </div>
                            <div className="flex-1">
                                <p className="text-xs font-semibold text-[var(--foreground)]">{profile.emergency_contact.name}</p>
                                <p className="text-[10px] text-[var(--foreground-subtle)]">{profile.emergency_contact.relation}</p>
                                <p className="text-[10px] text-[var(--foreground-muted)] mt-0.5">{profile.emergency_contact.phone}</p>
                            </div>
                        </div>

                        <Separator className="my-3" />

                        <div>
                            <p className="text-[10px] text-[var(--foreground-subtle)] uppercase tracking-wider mb-1.5 flex items-center gap-1">
                                <Languages className="w-3 h-3" /> Language Preference
                            </p>
                            <div className="flex gap-2">
                                {(["en", "hi", "hinglish"] as const).map((lang) => (
                                    <button
                                        key={lang}
                                        type="button"
                                        onClick={() => void handleLanguageChange(lang)}
                                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-all ${profile.language_pref === lang
                                            ? "border-blue-500/50 bg-blue-500/10 text-blue-400"
                                            : "border-[var(--border)] text-[var(--foreground-muted)]"
                                            }`}
                                    >
                                        {lang === "en" ? "English" : lang === "hi" ? "हिन्दी" : "Hinglish"}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Family Health Graph */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-purple-400" />
                            Family Health Graph
                            <Badge variant="secondary" className="ml-auto text-[9px]">{family.length} linked</Badge>
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {family.map((member, i) => (
                            <motion.div
                                key={member.name}
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: i * 0.05 }}
                                className="flex items-center gap-3 p-2.5 rounded-lg bg-[var(--surface-elevated)]"
                            >
                                <div className="w-8 h-8 rounded-lg bg-purple-500/10 flex items-center justify-center shrink-0">
                                    <Heart className="w-3.5 h-3.5 text-purple-400" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <p className="text-xs font-medium text-[var(--foreground)]">{member.name}</p>
                                        <Badge variant="secondary" className="text-[8px]">{member.relation}</Badge>
                                    </div>
                                    <p className="text-[10px] text-[var(--foreground-subtle)]">
                                        Age {member.age} · {member.conditions.length > 0 ? member.conditions.join(", ") : "No known conditions"}
                                    </p>
                                </div>
                                {member.conditions.length > 0 && (
                                    <div className="flex gap-1">
                                        {member.conditions.some((c) => profile.chronic_conditions.includes(c)) && (
                                            <Badge variant="warning" className="text-[8px]">Shared Risk</Badge>
                                        )}
                                    </div>
                                )}
                            </motion.div>
                        ))}
                        <p className="text-[9px] text-[var(--foreground-subtle)] pt-1">
                            <AlertCircle className="w-3 h-3 inline mr-1" />
                            Family history helps identify hereditary risk factors. Shared conditions are highlighted.
                        </p>
                    </CardContent>
                </Card>

                {/* Data Consent */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Shield className="w-4 h-4 text-amber-400" />
                            Data & Privacy
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {consents.map((consent) => (
                            <div
                                key={consent.id}
                                className="flex items-center gap-3 p-2.5 rounded-lg border border-[var(--border)]"
                            >
                                <div className="flex-1 min-w-0">
                                    <p className="text-xs font-medium text-[var(--foreground)]">{consent.purpose}</p>
                                    <p className="text-[10px] text-[var(--foreground-subtle)]">{consent.description}</p>
                                </div>
                                <button
                                    onClick={() => toggleConsent(consent.id)}
                                    className={`w-10 h-5 rounded-full transition-colors relative shrink-0 ${consent.enabled ? "bg-green-600" : "bg-[var(--surface)]"
                                        }`}
                                >
                                    <motion.div
                                        animate={{ x: consent.enabled ? 20 : 2 }}
                                        className="w-4 h-4 rounded-full bg-white absolute top-0.5"
                                    />
                                </button>
                            </div>
                        ))}
                        <div className="flex items-start gap-2 pt-2 text-[9px] text-[var(--foreground-subtle)]">
                            <Lock className="w-3 h-3 shrink-0 mt-0.5" />
                            Your data is protected by Supabase Auth, PostgreSQL Row-Level Security, and explicit sharing controls. Personal identifying information is never shared in research exports.
                        </div>
                    </CardContent>
                </Card>

                <DemoSessionPanel email={user.email} variant="card" />
            </div>
        </div>
    );
}
