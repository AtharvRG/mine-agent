"use client";

import React from "react";
import { ChevronDownIcon, CodeIcon, LockIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getStatusBadge, type ToolExecutionState } from "./tool";
import { CodeBlock } from "./code-block";
import { Terminal } from "./terminal";
import { looksLikeStackTrace, StackTraceCard } from "./stack-trace";

export interface SandboxExecutionTrace {
  callId: string;
  tool: "sandbox_exec" | "sandbox_install";
  language: string;
  code: string;
  filename?: string;
  offline?: boolean;
  state: ToolExecutionState;
  output: string;
  stderr: string;
  exitCode?: number;
  durationMs?: number;
}

export function SandboxCard({ item }: { item: SandboxExecutionTrace }) {
  const isRunning =
    item.state === "input-available" || item.state === "input-streaming";
  const hasTrace =
    item.exitCode !== undefined &&
    item.exitCode !== 0 &&
    looksLikeStackTrace(item.stderr || item.output);

  const title =
    item.tool === "sandbox_install"
      ? "Sandbox Package Install"
      : `Sandbox · ${item.language.toUpperCase()}${item.filename ? ` (${item.filename})` : ""}`;

  return (
    <Collapsible
      defaultOpen={true}
      className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] overflow-hidden"
    >
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-[var(--bg-pill)] transition-colors cursor-pointer">
        <div className="flex items-center gap-2 min-w-0">
          <CodeIcon className="size-3.5 text-[var(--fg-secondary)] shrink-0" />
          <span className="font-tech text-xs text-[var(--fg-primary)] truncate">
            {title}
          </span>
          {item.offline && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-tech text-[9px] text-amber-400">
              <LockIcon className="size-2.5" />
              OFFLINE
            </span>
          )}
          {getStatusBadge(item.state)}
          {item.durationMs !== undefined && !isRunning && (
            <span className="font-tech text-[10px] text-[var(--fg-muted)]">
              {(item.durationMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>
        <ChevronDownIcon className="size-3.5 text-[var(--fg-muted)] transition-transform group-data-[state=open]:rotate-180 shrink-0" />
      </CollapsibleTrigger>

      <CollapsibleContent>
        <Tabs defaultValue={isRunning ? "output" : "code"}>
          <div className="border-t border-b border-[var(--border-hairline)] px-2">
            <TabsList className="gap-1">
              <TabsTrigger
                value="code"
                className="border-b-2 border-transparent px-3 py-2 font-tech text-[11px] text-[var(--fg-muted)] data-[state=active]:border-[var(--fg-primary)] data-[state=active]:text-[var(--fg-primary)]"
              >
                Code
              </TabsTrigger>
              <TabsTrigger
                value="output"
                className="border-b-2 border-transparent px-3 py-2 font-tech text-[11px] text-[var(--fg-muted)] data-[state=active]:border-[var(--fg-primary)] data-[state=active]:text-[var(--fg-primary)]"
              >
                Terminal
              </TabsTrigger>
              {hasTrace && (
                <TabsTrigger
                  value="trace"
                  className="border-b-2 border-transparent px-3 py-2 font-tech text-[11px] text-red-400 data-[state=active]:border-red-400"
                >
                  Stack Trace
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <TabsContent value="code">
            <CodeBlock
              code={item.code || "(no code)"}
              language={item.language}
              showLineNumbers
              className="my-0 rounded-none border-0"
            />
          </TabsContent>

          <TabsContent value="output">
            <Terminal
              output={item.output || item.stderr}
              title={
                item.exitCode !== undefined
                  ? `Exit ${item.exitCode}`
                  : "Running..."
              }
              isStreaming={isRunning}
            />
          </TabsContent>

          {hasTrace && (
            <TabsContent value="trace" className="p-3">
              <StackTraceCard trace={item.stderr || item.output} />
            </TabsContent>
          )}
        </Tabs>
      </CollapsibleContent>
    </Collapsible>
  );
}