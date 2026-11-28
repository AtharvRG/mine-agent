"use client";

import React, { createContext, useContext, useState } from "react";
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const EnvCtx = createContext<{
  showValues: boolean;
  setShowValues: (v: boolean) => void;
}>({ showValues: false, setShowValues: () => {} });

export function EnvironmentVariables({
  children,
  defaultShowValues = false,
  onToggleReveal,
  className,
}: {
  children: React.ReactNode;
  defaultShowValues?: boolean;
  onToggleReveal?: (show: boolean) => void;
  className?: string;
}) {
  const [showValues, setShow] = useState(defaultShowValues);
  const setShowValues = (next: boolean) => {
    setShow(next);
    onToggleReveal?.(next);
  };
  return (
    <EnvCtx.Provider value={{ showValues, setShowValues }}>
      <div
        className={cn(
          "rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden",
          className
        )}
      >
        {children}
      </div>
    </EnvCtx.Provider>
  );
}

export function EnvironmentVariablesHeader({
  title,
}: {
  title: string;
}) {
  const { showValues, setShowValues } = useContext(EnvCtx);
  return (
    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2">
      <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
        {title}
      </span>
      <div className="flex items-center gap-2 text-[var(--fg-muted)]">
        {showValues ? <EyeIcon className="size-3.5" /> : <EyeOffIcon className="size-3.5" />}
        <Switch checked={showValues} onCheckedChange={setShowValues} />
      </div>
    </div>
  );
}

export function EnvironmentVariableRow({
  name,
  maskedValue,
  rawValue,
}: {
  name: string;
  maskedValue: string;
  rawValue?: string;
}) {
  const { showValues } = useContext(EnvCtx);
  const [copied, setCopied] = useState(false);

  const displayed = showValues && rawValue ? rawValue : maskedValue;

  const copy = async () => {
    const val = rawValue || maskedValue;
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2 border-b last:border-b-0 border-[var(--border-hairline)] font-tech text-[11px]">
      <span className="text-[var(--fg-secondary)] shrink-0">{name}</span>
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={cn(
            "truncate text-[var(--fg-muted)]",
            !showValues && "select-none"
          )}
        >
          {displayed}
        </span>
        {rawValue && (
          <button
            type="button"
            onClick={copy}
            className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer shrink-0"
            aria-label="Copy key"
          >
            {copied ? (
              <CheckIcon className="size-3" />
            ) : (
              <CopyIcon className="size-3" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}