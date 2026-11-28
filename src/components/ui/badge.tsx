"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline";
}

export function Badge({
  className,
  variant = "secondary",
  ...props
}: BadgeProps) {
  const styles = {
    default: "bg-[var(--fg-primary)] text-[var(--bg-canvas)]",
    secondary:
      "bg-[var(--bg-pill)] text-[var(--fg-secondary)] border border-[var(--border-hairline)]",
    outline:
      "border border-[var(--border-strong)] text-[var(--fg-primary)] bg-transparent",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 font-tech text-[10px] uppercase tracking-wider",
        styles[variant],
        className
      )}
      {...props}
    />
  );
}