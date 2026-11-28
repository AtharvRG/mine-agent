"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface ParsedFrame {
  raw: string;
  fn: string | null;
  file: string | null;
  line: number | null;
  isInternal: boolean;
}

interface ParsedTrace {
  errorType: string;
  errorMessage: string;
  frames: ParsedFrame[];
}

export function looksLikeStackTrace(text: string): boolean {
  return (
    text.includes("Traceback (most recent call last):") ||
    /^panic:/m.test(text) ||
    /^\s+at\s+.+:\d+:\d+/m.test(text)
  );
}

function parseUniversalStackTrace(raw: string): ParsedTrace {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

  // 1. Python Traceback
  if (raw.includes("Traceback (most recent call last):")) {
    const frames: ParsedFrame[] = [];
    for (const line of lines) {
      const m = line.match(/^\s*File "([^"]+)", line (\d+)(?:, in (.+))?$/);
      if (m) {
        const file = m[1];
        frames.push({
          raw: line.trim(),
          file,
          line: Number(m[2]),
          fn: m[3] || null,
          isInternal:
            file.includes("site-packages") || file.includes("\\Lib\\"),
        });
      }
    }
    const last = lines[lines.length - 1]?.trim() || "Python Error";
    const errMatch = last.match(/^([A-Za-z0-9_.]+(?:Error|Exception|Warning)):\s*(.*)$/);
    return {
      errorType: errMatch ? errMatch[1] : "PythonError",
      errorMessage: errMatch ? errMatch[2] : last,
      frames,
    };
  }

  // 2. Go Panic
  if (/^panic:/m.test(raw)) {
    const panicLine = lines.find((l) => l.startsWith("panic:")) || lines[0];
    const frames: ParsedFrame[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*(.+\.go):(\d+)/);
      if (m) {
        frames.push({
          raw: lines[i].trim(),
          file: m[1],
          line: Number(m[2]),
          fn: i > 0 ? lines[i - 1].trim() : null,
          isInternal: m[1].includes("/src/runtime/") || m[1].includes("\\src\\runtime\\"),
        });
      }
    }
    return {
      errorType: "panic",
      errorMessage: panicLine.replace(/^panic:\s*/, ""),
      frames,
    };
  }

  // 3. JavaScript / Node Stack
  const first = lines[0]?.trim() || "Error";
  const jsErr = first.match(/^(\w+Error|Error):\s*(.*)$/);
  const frames: ParsedFrame[] = [];
  for (const l of lines.slice(1)) {
    const m =
      l.trim().match(/^at\s+(.+?)\s+\((.+):(\d+):\d+\)$/) ||
      l.trim().match(/^at\s+()(.+):(\d+):\d+$/);
    if (m) {
      frames.push({
        raw: l.trim(),
        fn: m[1] || null,
        file: m[2],
        line: Number(m[3]),
        isInternal: m[2].includes("node_modules") || m[2].startsWith("node:"),
      });
    }
  }
  return {
    errorType: jsErr ? jsErr[1] : "Error",
    errorMessage: jsErr ? jsErr[2] : first,
    frames,
  };
}

export function StackTraceCard({
  trace,
  defaultOpen = true,
  className,
}: {
  trace: string;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const parsed = useMemo(() => parseUniversalStackTrace(trace), [trace]);

  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(trace);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-xl border border-red-500/30 bg-[var(--bg-canvas)] font-tech text-xs",
        className
      )}
    >
      <div
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer hover:bg-[var(--bg-pill)]"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangleIcon className="size-3.5 shrink-0 text-red-400" />
          <span className="font-semibold text-red-400 shrink-0">
            {parsed.errorType}
          </span>
          <span className="truncate text-[var(--fg-primary)]">
            {parsed.errorMessage}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={copy}
            className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            aria-label="Copy stack trace"
          >
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
          </button>
          <ChevronDownIcon
            className={cn(
              "size-3.5 text-[var(--fg-muted)] transition-transform",
              open && "rotate-180"
            )}
          />
        </div>
      </div>

      {open && (
        <div className="border-t border-[var(--border-hairline)] p-3 space-y-1 max-h-64 overflow-y-auto">
          {parsed.frames.length > 0 ? (
            parsed.frames.map((f, idx) => (
              <div
                key={idx}
                className={cn(
                  "text-[11px] leading-5",
                  f.isInternal
                    ? "text-[var(--fg-muted)] opacity-60"
                    : "text-[var(--fg-secondary)]"
                )}
              >
                {f.fn && (
                  <span className="text-[var(--fg-primary)]">{f.fn} </span>
                )}
                {f.file && (
                  <span>
                    ({f.file}
                    {f.line ? `:${f.line}` : ""})
                  </span>
                )}
              </div>
            ))
          ) : (
            <pre className="whitespace-pre-wrap text-[11px] text-[var(--fg-secondary)] m-0">
              {trace}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}