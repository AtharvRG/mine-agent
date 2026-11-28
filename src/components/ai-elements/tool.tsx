"use client";

import React, { useState, createContext, useContext } from "react";
import {
  WrenchIcon,
  ChevronDownIcon,
  CheckCircle2Icon,
  Loader2Icon,
  AlertCircleIcon,
} from "lucide-react";

export type ToolExecutionState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-error"
  | "output-denied";

const ToolContext = createContext<{ open: boolean; setOpen: (v: boolean) => void }>({
  open: false,
  setOpen: () => {},
});

export function getStatusBadge(state: ToolExecutionState) {
  switch (state) {
    case "input-streaming":
    case "input-available":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-pill)] border border-[var(--border-hairline)] px-2 py-0.5 font-tech text-[10px] text-[var(--fg-secondary)]">
          <Loader2Icon className="size-2.5 animate-spin" />
          RUNNING
        </span>
      );
    case "approval-requested":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 font-tech text-[10px] text-amber-400">
          WAITING APPROVAL
        </span>
      );
    case "output-available":
    case "approval-responded":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-pill)] border border-[var(--border-hairline)] px-2 py-0.5 font-tech text-[10px] text-[var(--fg-primary)]">
          <CheckCircle2Icon className="size-2.5" />
          DONE
        </span>
      );
    case "output-error":
    case "output-denied":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 border border-red-500/30 px-2 py-0.5 font-tech text-[10px] text-red-400">
          <AlertCircleIcon className="size-2.5" />
          {state === "output-denied" ? "DENIED" : "ERROR"}
        </span>
      );
  }
}

export function Tool({
  defaultOpen = false,
  children,
  className = "",
}: {
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <ToolContext.Provider value={{ open, setOpen }}>
      <div
        className={`rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] overflow-hidden ${className}`}
      >
        {children}
      </div>
    </ToolContext.Provider>
  );
}

export function ToolHeader({
  title,
  type,
  state,
}: {
  title?: string;
  type: string;
  state: ToolExecutionState;
}) {
  const { open, setOpen } = useContext(ToolContext);
  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs hover:bg-[var(--bg-pill)] transition cursor-pointer"
    >
      <div className="flex items-center gap-2">
        <WrenchIcon className="size-3.5 text-[var(--fg-secondary)]" />
        <span className="font-tech font-medium text-[var(--fg-primary)]">
          {title || type}
        </span>
        {getStatusBadge(state)}
      </div>
      <ChevronDownIcon
        className={`size-3.5 text-[var(--fg-muted)] transition-transform ${
          open ? "rotate-180" : ""
        }`}
      />
    </button>
  );
}

export function ToolContent({ children }: { children: React.ReactNode }) {
  const { open } = useContext(ToolContext);
  if (!open) return null;
  return (
    <div className="border-t border-[var(--border-hairline)] p-3 space-y-2.5 text-xs">
      {children}
    </div>
  );
}

export function ToolInput({ input }: { input: unknown }) {
  return (
    <div>
      <div className="font-tech text-[10px] uppercase tracking-wider text-[var(--fg-muted)] mb-1">
        Input Parameters
      </div>
      <pre className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 font-tech text-[11px] text-[var(--fg-secondary)] overflow-x-auto">
        {JSON.stringify(input, null, 2)}
      </pre>
    </div>
  );
}

export function ToolOutput({
  output,
  errorText,
}: {
  output?: React.ReactNode;
  errorText?: string;
}) {
  return (
    <div>
      <div className="font-tech text-[10px] uppercase tracking-wider text-[var(--fg-muted)] mb-1">
        Output
      </div>
      {errorText ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-400">
          {errorText}
        </div>
      ) : (
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-xs text-[var(--fg-secondary)]">
          {output}
        </div>
      )}
    </div>
  );
}