import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-tight transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]",
        secondary:
          "border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)]",
        success:
          "border-[var(--safe-border)] bg-[var(--safe-bg)] text-[var(--safe)]",
        warning:
          "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]",
        destructive:
          "border-[var(--critical-border)] bg-[var(--critical-bg)] text-[var(--critical)]",
        critical:
          "border-red-500/45 bg-red-500/15 text-[var(--critical)] font-semibold",
        outline:
          "border-[var(--border)] bg-transparent text-[var(--foreground-muted)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
