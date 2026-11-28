"use client";

import React from "react";
import { ChevronsUpDownIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { cn } from "@/lib/utils";

export function PlanCard({
  title,
  description,
  isStreaming = false,
  defaultOpen = true,
  badge,
  children,
  footer,
  className,
}: {
  title: string;
  description?: string;
  isStreaming?: boolean;
  defaultOpen?: boolean;
  badge?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className={cn(
        "rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] overflow-hidden",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[var(--border-hairline)]">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-[var(--fg-primary)] truncate">
              {isStreaming ? (
                <TextShimmer duration={2.2}>{title}</TextShimmer>
              ) : (
                title
              )}
            </span>
            {badge}
          </div>
          {description && (
            <p className="font-tech text-[11px] text-[var(--fg-secondary)] truncate">
              {isStreaming ? (
                <TextShimmer duration={2.4}>{description}</TextShimmer>
              ) : (
                description
              )}
            </p>
          )}
        </div>
        <CollapsibleTrigger
          aria-label="Toggle plan details"
          className="inline-flex size-7 items-center justify-center rounded-full text-[var(--fg-muted)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)] cursor-pointer shrink-0"
        >
          <ChevronsUpDownIcon className="size-3.5" />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="p-4 space-y-3">{children}</CollapsibleContent>
      {footer && (
        <div className="px-4 py-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50">
          {footer}
        </div>
      )}
    </Collapsible>
  );
}
