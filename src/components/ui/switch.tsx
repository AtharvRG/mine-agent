"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps
  extends Omit<React.ComponentProps<"button">, "onChange"> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

export function Switch({
  checked = false,
  onCheckedChange,
  disabled,
  className,
  ...props
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer disabled:opacity-40",
        checked
          ? "bg-[var(--fg-primary)] border-[var(--fg-primary)]"
          : "bg-[var(--bg-pill)] border-[var(--border-strong)]",
        className
      )}
      {...props}
    >
      <span
        className={cn(
          "pointer-events-none block size-3.5 rounded-full transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]",
          checked
            ? "translate-x-4 bg-[var(--bg-canvas)]"
            : "translate-x-0.5 bg-[var(--fg-secondary)]"
        )}
      />
    </button>
  );
}