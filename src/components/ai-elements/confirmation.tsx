"use client";

import React from "react";
import { ShieldAlertIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function ConfirmationCard({
  title,
  subtitle,
  children,
  actions,
  accent = "default",
  className,
}: {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  accent?: "default" | "amber";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border bg-[var(--bg-elevated)] p-4 space-y-3 animate-reveal-up",
        accent === "amber"
          ? "border-amber-500/40"
          : "border-[var(--border-strong)]",
        className
      )}
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlertIcon
          className={cn(
            "size-4 mt-0.5 shrink-0",
            accent === "amber" ? "text-amber-400" : "text-[var(--fg-primary)]"
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-[var(--fg-primary)]">
            {title}
          </div>
          {subtitle && (
            <div className="font-tech text-[11px] text-[var(--fg-secondary)] mt-0.5">
              {subtitle}
            </div>
          )}
        </div>
      </div>
      {children && <div className="space-y-2.5">{children}</div>}
      {actions && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
          {actions}
        </div>
      )}
    </div>
  );
}
