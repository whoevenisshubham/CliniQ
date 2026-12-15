"use client";

import React from "react";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/utils";

export function LoadingSkeletonGrid({
  cards = 4,
  rows = 4,
  className,
}: {
  cards?: number;
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn("space-y-5", className)} aria-busy="true" aria-label="Loading workspace data">
      {cards > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: cards }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
            >
              <div className="h-3 w-24 rounded skeleton-shimmer" />
              <div className="h-7 w-16 rounded-md skeleton-shimmer" />
              <div className="h-2.5 w-32 rounded skeleton-shimmer" />
            </div>
          ))}
        </div>
      )}
      {rows > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 py-2">
              <div className="flex items-center gap-3 flex-1">
                <div className="w-9 h-9 rounded-full skeleton-shimmer shrink-0" />
                <div className="space-y-2 flex-1 max-w-sm">
                  <div className="h-3.5 w-2/3 rounded skeleton-shimmer" />
                  <div className="h-2.5 w-1/2 rounded skeleton-shimmer" />
                </div>
              </div>
              <div className="h-7 w-20 rounded-lg skeleton-shimmer shrink-0" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)]/60 px-6 py-12 text-center",
        className
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--primary)]">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-[var(--foreground)]">{title}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--foreground-muted)]">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  message,
  onRetry,
  className,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--critical-border)] bg-[var(--critical-bg)] px-4 py-3.5",
        className
      )}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="h-4 w-4 shrink-0 text-[var(--critical)] mt-0.5" />
        <div>
          <p className="text-xs font-semibold text-[var(--critical)]">{title}</p>
          <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} className="gap-1.5 shrink-0">
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
