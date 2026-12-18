"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface RagCitation {
  ref: string;
  sourceId: string;
  sourceType: string;
  title: string;
  page: number;
  excerpt: string;
}

interface DocumentJumpPreviewProps {
  citation: RagCitation | null;
  onClose: () => void;
}

export function DocumentJumpPreview({ citation, onClose }: DocumentJumpPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageNum, setPageNum] = useState<number>(citation?.page || 1);
  const [numPages, setNumPages] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.15);
  const [isLoading, setIsLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const pdfDocRef = useRef<unknown>(null);

  useEffect(() => {
    if (!citation) return;
    setPageNum(Math.max(1, citation.page || 1));
    setPreviewError(null);
    setImageUrl(null);
    setTextContent(null);
    pdfDocRef.current = null;

    if (citation.sourceType !== "document") return;

    let cancelled = false;
    let objectUrlToRevoke: string | null = null;

    async function loadDocument() {
      if (!citation) return;
      setIsLoading(true);
      try {
        const res = await fetch(
          `/api/documents/${encodeURIComponent(citation.sourceId)}/content`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          throw new Error(`Document preview unavailable (HTTP ${res.status})`);
        }
        const contentType = res.headers.get("content-type") ?? "";
        const blob = await res.blob();
        if (cancelled) return;

        if (contentType.startsWith("image/")) {
          const url = URL.createObjectURL(blob);
          objectUrlToRevoke = url;
          setImageUrl(url);
          setNumPages(1);
          return;
        }

        if (contentType.startsWith("text/")) {
          const txt = await blob.text();
          if (cancelled) return;
          setTextContent(txt.slice(0, 100_000));
          setNumPages(1);
          return;
        }

        const buf = await blob.arrayBuffer();
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loadingTask = pdfjs.getDocument({ data: buf });
        const doc = await loadingTask.promise;
        if (cancelled) return;
        pdfDocRef.current = doc;
        setNumPages(doc.numPages || 1);
        setPageNum(Math.min(Math.max(1, citation.page || 1), doc.numPages || 1));
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err instanceof Error ? err.message : "Could not render PDF preview; showing matched excerpt."
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void loadDocument();
    return () => {
      cancelled = true;
      if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
    };
  }, [citation]);

  useEffect(() => {
    const doc = pdfDocRef.current as {
      getPage?: (n: number) => Promise<{
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> };
      }>;
    } | null;
    if (!doc?.getPage || !canvasRef.current) return;

    let cancelled = false;
    async function renderPage() {
      if (!doc?.getPage || !canvasRef.current) return;
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {
        // Non-fatal render error
      }
    }
    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [pageNum, scale, isLoading]);

  if (!citation) return null;

  return (
    <div className="w-full lg:w-[45%] border-t lg:border-t-0 lg:border-l border-[var(--border)] bg-[var(--card)] flex flex-col h-[60vh] lg:h-full">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--background-secondary)]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-blue-400 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Badge variant="outline" className="text-[10px] font-mono">
                {citation.ref}
              </Badge>
              <span className="text-xs font-semibold text-[var(--foreground)] truncate">
                {citation.title}
              </span>
            </div>
            <p className="text-[10px] text-[var(--foreground-subtle)] capitalize">
              {citation.sourceType.replace("_", " ")} · Page {pageNum}
            </p>
          </div>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" onClick={onClose}>
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Highlighted excerpt callout */}
      <div className="px-4 py-2.5 border-b border-[var(--border)] bg-amber-500/8">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300 mb-1">
          Matched Evidence Excerpt
        </p>
        <p className="text-xs text-[var(--foreground)] leading-relaxed">{citation.excerpt}</p>
      </div>

      {citation.sourceType === "document" ? (
        <>
          <div className="flex items-center justify-between px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface)] text-xs">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </Button>
              <span className="text-[11px] font-mono px-1">
                {pageNum} / {numPages}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={pageNum >= numPages}
                onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </Button>
              <span className="text-[11px] font-mono w-10 text-center">{Math.round(scale * 100)}%</span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={() => setScale((s) => Math.min(2, Number((s + 0.15).toFixed(2))))}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-4 flex justify-center items-start bg-[var(--background)]">
            {isLoading ? (
              <div className="py-12 flex items-center gap-2 text-xs text-[var(--foreground-subtle)]">
                <Loader2 className="w-4 h-4 animate-spin" /> Rendering PDF page {pageNum}...
              </div>
            ) : previewError ? (
              <div className="p-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--foreground-muted)] max-w-sm text-center">
                {previewError}
              </div>
            ) : imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt={citation.title} className="max-w-full rounded-lg border border-[var(--border)]" />
            ) : textContent !== null ? (
              <pre className="w-full p-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--foreground)] whitespace-pre-wrap font-mono leading-relaxed">
                {textContent}
              </pre>
            ) : (
              <canvas ref={canvasRef} className="rounded-lg border border-[var(--border)] shadow-lg max-w-full" />
            )}
          </div>
        </>
      ) : (
        <div className="p-5 space-y-3 text-xs">
          <p className="text-[var(--foreground-muted)]">
            This citation comes from your sealed consultation record.
          </p>
          <Link href={`/consultations?version=${encodeURIComponent(citation.sourceId)}`}>
            <Button size="sm" variant="outline" className="gap-1.5">
              Open Full Approved Visit <ExternalLink className="w-3.5 h-3.5" />
            </Button>
          </Link>
        </div>
      )}
    </div>
  );
}
