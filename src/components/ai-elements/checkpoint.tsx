"use client";

import React from "react";
import { BookmarkIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function CheckpointDivider({
  label,
  actionLabel,
  onAction,
  className,
}: {
  label: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 py-1 font-tech text-[10px] uppercase tracking-wider text-[var(--fg-muted)]",
        className
      )}
    >
      <BookmarkIcon className="size-3 shrink-0" />
      <span className="shrink-0">{label}</span>
      <div className="h-px flex-1 bg-[var(--border-hairline)]" />
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-full border border-[var(--border-hairline)] px-2.5 py-0.5 text-[10px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
