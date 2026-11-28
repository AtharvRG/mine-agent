"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Ansi from "ansi-to-react";
import { CheckIcon, CopyIcon, TerminalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Terminal({
  output,
  title = "Output",
  isStreaming = false,
  className,
}: {
  output: string;
  title?: string;
  isStreaming?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [output]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  }, [output]);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]",
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2 font-tech text-[11px] text-[var(--fg-muted)]">
        <div className="flex items-center gap-2">
          <TerminalIcon className="size-3.5" />
          <span>{title}</span>
          {isStreaming && (
            <span className="text-[10px] text-[var(--fg-secondary)]">
              streaming...
            </span>
          )}
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={copy}
          className="size-6"
          aria-label="Copy output"
        >
          {copied ? (
            <CheckIcon className="size-3" />
          ) : (
            <CopyIcon className="size-3" />
          )}
        </Button>
      </div>

      <div
        ref={scrollRef}
        className="max-h-80 overflow-auto p-3.5 font-tech text-[12px] leading-relaxed"
      >
        <pre className="whitespace-pre-wrap break-words m-0">
          {output ? (
            <Ansi>{output}</Ansi>
          ) : (
            <span className="text-[var(--fg-muted)]">(no output)</span>
          )}
          {isStreaming && (
            <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-[var(--fg-primary)] align-middle" />
          )}
        </pre>
      </div>
    </div>
  );
}