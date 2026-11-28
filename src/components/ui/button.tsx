"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ComponentProps<"button"> {
  variant?: "default" | "outline" | "ghost" | "secondary" | "destructive";
  size?: "default" | "sm" | "icon";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
      default:
        "bg-[var(--fg-primary)] text-[var(--bg-canvas)] hover:opacity-90 font-medium",
      outline:
        "border border-[var(--border-hairline)] bg-transparent text-[var(--fg-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-pill)]",
      ghost:
        "bg-transparent text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)]",
      secondary:
        "bg-[var(--bg-pill)] text-[var(--fg-primary)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)]",
      destructive:
        "border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20",
    };

    const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
      default: "h-9 px-3.5 text-xs rounded-full",
      sm: "h-7 px-2.5 text-[11px] rounded-full",
      icon: "size-8 rounded-full p-0",
    };

    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:pointer-events-none tactile-press",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";