"use client";

import React, { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import {
  Check,
  Copy,
  ExternalLink,
  Printer,
  QrCode,
  ShieldCheck,
  Volume2,
  Square,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface PrescriptionStudioModalProps {
  open: boolean;
  onClose: () => void;
  emrVersionId?: string | null;
  verificationHash?: string | null;
  patientName: string;
  vernacularHeadline?: string | null;
  vernacularText?: string | null;
  onFallbackReport?: () => void;
}

export function PrescriptionStudioModal({
  open,
  onClose,
  emrVersionId,
  verificationHash,
  patientName,
  vernacularHeadline,
  vernacularText,
  onFallbackReport,
}: PrescriptionStudioModalProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  if (!open) return null;

  const verifyUrl = verificationHash ? `/verify/${verificationHash}` : null;
  const approvedDocUrl = emrVersionId ? `/api/clinical/approved/${emrVersionId}` : null;

  const handleCopyVerify = async () => {
    if (!verifyUrl || typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${verifyUrl}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };

  const handlePrint = () => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.focus();
      iframeRef.current.contentWindow.print();
    } else if (approvedDocUrl && typeof window !== "undefined") {
      window.open(approvedDocUrl, "_blank", "noopener,noreferrer");
    } else if (onFallbackReport) {
      onFallbackReport();
    }
  };

  const handleToggleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const text = [vernacularHeadline, vernacularText].filter(Boolean).join(". ");
    if (!text) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
    utt.rate = 0.95;
    utt.onend = () => setSpeaking(false);
    utt.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utt);
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
            setSpeaking(false);
            onClose();
          }
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97 }}
          className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--background)] shadow-2xl overflow-hidden"
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border)] bg-[var(--background-secondary)]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <QrCode className="w-4 h-4 text-emerald-500" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[var(--foreground)]">
                  A4 Prescription &amp; QR Verification Studio
                </h2>
                <p className="text-[11px] text-[var(--foreground-muted)]">
                  {patientName} {verificationHash ? `· Seal ${verificationHash.slice(0, 12)}…` : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(vernacularHeadline || vernacularText) && (
                <Button type="button" variant="outline" size="sm" onClick={handleToggleSpeech} className="gap-1.5 text-xs">
                  {speaking ? <Square className="w-3 h-3 text-red-400" /> : <Volume2 className="w-3.5 h-3.5 text-violet-400" />}
                  {speaking ? "Stop Audio" : "Listen Care Plan"}
                </Button>
              )}

              {verifyUrl && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyVerify()} className="gap-1.5 text-xs">
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copied ? "Copied Link" : "Copy Seal URL"}
                  </Button>
                  <Link
                    href={verifyUrl}
                    target="_blank"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Public Verify
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </>
              )}

              <Button type="button" size="sm" onClick={handlePrint} className="gap-1.5 text-xs">
                <Printer className="w-3.5 h-3.5" />
                Print A4 PDF
              </Button>

              <button
                type="button"
                aria-label="Close studio"
                onClick={() => {
                  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
                  setSpeaking(false);
                  onClose();
                }}
                className="p-1.5 rounded-lg hover:bg-[var(--surface)] text-[var(--foreground-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Body: Live A4 approved HTML frame */}
          <div className="flex-1 bg-[var(--surface-elevated)] p-4 overflow-y-auto min-h-[420px] flex flex-col">
            {approvedDocUrl ? (
              <iframe
                ref={iframeRef}
                src={approvedDocUrl}
                sandbox="allow-same-origin allow-modals"
                title={`Approved A4 Prescription for ${patientName}`}
                className="w-full flex-1 min-h-[520px] rounded-xl border border-[var(--border)] bg-white shadow-md"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-3">
                <Badge variant="secondary">Draft Preview</Badge>
                <p className="text-sm font-medium text-[var(--foreground)]">
                  Seal the consultation first to generate the tamper-evident SHA-256 QR A4 document, or launch quick HTML report.
                </p>
                {onFallbackReport && (
                  <Button type="button" size="sm" onClick={onFallbackReport} className="gap-1.5">
                    <Printer className="w-3.5 h-3.5" />
                    Open Standalone HTML Report
                  </Button>
                )}
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
