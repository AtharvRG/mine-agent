"use client";

import React from "react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import type { TokenUsage } from "@/lib/daemon-client";

const ICON_RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * ICON_RADIUS;

function compactNum(n: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact" }).format(n);
}

export function ContextMeter({
  usage,
  maxTokens = 128_000,
}: {
  usage: TokenUsage | null;
  maxTokens?: number;
}) {
  const usedTokens = usage?.totalTokens || 0;
  if (usedTokens === 0) return null;

  const ratio = Math.min(1, usedTokens / maxTokens);
  const pct = `${(ratio * 100).toFixed(1)}%`;
  const dashOffset = CIRCUMFERENCE * (1 - ratio);

  return (
    <HoverCard openDelay={40} closeDelay={120}>
      <HoverCardTrigger>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-tech text-[10px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] transition-colors cursor-pointer"
          aria-label="Context usage"
        >
          <span>{pct}</span>
          <svg width="16" height="16" viewBox="0 0 22 22">
            <circle
              cx="11"
              cy="11"
              r={ICON_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              opacity="0.2"
            />
            <circle
              cx="11"
              cy="11"
              r={ICON_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              style={{ transform: "rotate(-90deg)", transformOrigin: "center" }}
            />
          </svg>
        </button>
      </HoverCardTrigger>

      <HoverCardContent side="top" align="end" width={230} className="p-0 overflow-hidden">
        <div className="p-3 space-y-2 border-b border-[var(--border-hairline)]">
          <div className="flex items-center justify-between font-tech text-[11px]">
            <span className="text-[var(--fg-primary)]">{pct}</span>
            <span className="text-[var(--fg-muted)]">
              {compactNum(usedTokens)} / {compactNum(maxTokens)}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-pill)] overflow-hidden">
            <div
              className="h-full bg-[var(--fg-primary)] rounded-full transition-all"
              style={{ width: `${Math.min(100, ratio * 100)}%` }}
            />
          </div>
        </div>
        <div className="p-3 space-y-1.5 font-tech text-[11px]">
          <div className="flex justify-between">
            <span className="text-[var(--fg-muted)]">Input</span>
            <span>{compactNum(usage?.inputTokens || 0)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--fg-muted)]">Output</span>
            <span>{compactNum(usage?.outputTokens || 0)}</span>
          </div>
          {(usage?.reasoningTokens || 0) > 0 && (
            <div className="flex justify-between">
              <span className="text-[var(--fg-muted)]">Reasoning</span>
              <span>{compactNum(usage?.reasoningTokens || 0)}</span>
            </div>
          )}
          {(usage?.cachedInputTokens || 0) > 0 && (
            <div className="flex justify-between">
              <span className="text-[var(--fg-muted)]">Cached</span>
              <span>{compactNum(usage?.cachedInputTokens || 0)}</span>
            </div>
          )}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}