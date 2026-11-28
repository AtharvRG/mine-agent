"use client";

import React from "react";
import { ChevronDownIcon, ClockIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export interface QueueRowItem {
  id: string;
  title: string;
  description?: string;
  status?: "active" | "pending" | "completed";
}

export function QueueCard({
  label,
  items,
  defaultOpen = true,
  className,
}: {
  label: string;
  items: QueueRowItem[];
  defaultOpen?: boolean;
  className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <div
      className={cn(
        "rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2",
        className
      )}
    >
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left font-tech text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer">
          <span className="inline-flex items-center gap-2">
            <ChevronDownIcon className="size-3.5 transition-transform group-data-[state=closed]:-rotate-90" />
            <ClockIcon className="size-3.5 text-amber-400" />
            <span>
              {items.length} {label}
            </span>
          </span>
        </CollapsibleTrigger>

        <CollapsibleContent className="mt-1.5 max-h-44 overflow-y-auto space-y-1">
          {items.map((item) => {
            const done = item.status === "completed";
            const active = item.status === "active";
            return (
              <div
                key={item.id}
                className="flex items-start gap-2.5 rounded-xl px-2.5 py-1.5 font-tech text-xs hover:bg-[var(--bg-pill)]"
              >
                <span
                  className={cn(
                    "mt-1.5 size-2 rounded-full shrink-0",
                    active
                      ? "bg-emerald-400 animate-pulse"
                      : done
                        ? "bg-[var(--fg-muted)] opacity-40"
                        : "border border-amber-400 bg-amber-400/20"
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      "truncate",
                      done
                        ? "text-[var(--fg-muted)] line-through"
                        : "text-[var(--fg-primary)]"
                    )}
                  >
                    {item.title}
                  </div>
                  {item.description && (
                    <div className="text-[10px] text-[var(--fg-muted)] truncate">
                      {item.description}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
