"use client";

import React, { useState } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ExternalLinkIcon,
  PencilIcon,
  PlayIcon,
  SquareIcon,
} from "lucide-react";
import { ConfirmationCard } from "@/components/ai-elements/confirmation";
import { PlanCard } from "@/components/ai-elements/plan";
import { CheckpointDivider } from "@/components/ai-elements/checkpoint";
import { Button } from "@/components/ui/button";
import type { PlaybookItem, PlaybookRunItem } from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

export function PlaybookLaunchCard({
  playbook,
  onStart,
  onEdit,
  onCancel,
}: {
  playbook: PlaybookItem;
  onStart: (inputs: Record<string, string>) => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const [inputs, setInputs] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of playbook.inputsSchema) {
      init[f.key] = f.defaultValue;
    }
    return init;
  });

  const gateCount = JSON.stringify(playbook.blocks).match(
    /"type":"(confirm|handoff)"/g
  )?.length;

  return (
    <ConfirmationCard
      title={`Run Playbook: ${playbook.title} (/${playbook.slug})`}
      subtitle={`${playbook.blocks.length} top-level block(s) | ${gateCount || 0} human checkpoint(s)`}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="outline" onClick={onEdit}>
            <PencilIcon className="size-3" />
            <span>Edit Blocks</span>
          </Button>
          <Button size="sm" onClick={() => onStart(inputs)}>
            <PlayIcon className="size-3" />
            <span>Run Now</span>
          </Button>
        </>
      }
    >
      {playbook.inputsSchema.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {playbook.inputsSchema.map((f) => (
            <label key={f.key} className="space-y-1">
              <span className="font-tech text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
                {f.key}
              </span>
              <input
                value={inputs[f.key] ?? ""}
                onChange={(e) =>
                  setInputs((p) => ({ ...p, [f.key]: e.target.value }))
                }
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </label>
          ))}
        </div>
      )}
    </ConfirmationCard>
  );
}

function renderCellValue(val: unknown) {
  const s = String(val ?? "").trim();
  if (!s) return <span className="text-[var(--fg-muted)]">—</span>;
  if (/^https?:\/\//i.test(s)) {
    let label = s;
    try {
      label = new URL(s).hostname.replace(/^www\./, "");
    } catch {
      // keep raw
    }
    return (
      <a
        href={s}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="inline-flex items-center gap-1 text-[var(--fg-primary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-[var(--fg-primary)]"
      >
        <span className="truncate max-w-[140px]">{label}</span>
        <ExternalLinkIcon className="size-2.5 shrink-0 opacity-70" />
      </a>
    );
  }
  return <span className="break-words">{s}</span>;
}

function PauseDecisionCard({
  pausePrompt,
  onResume,
}: {
  pausePrompt: NonNullable<PlaybookRunItem["pausePrompt"]>;
  onResume: (payload: {
    approved: boolean;
    selectedRowIndices?: number[];
    note?: string;
  }) => void;
}) {
  const allTables = pausePrompt.allTables || {};
  const tableNames = Object.keys(allTables);
  const primaryTable = pausePrompt.tableName || tableNames[0] || "";
  const primaryRows = pausePrompt.rows || allTables[primaryTable] || [];

  const [activeTab, setActiveTab] = useState<string>(primaryTable);
  const [selectedIndices, setSelectedIndices] = useState<number[]>(() =>
    primaryRows.map((_, i) => i)
  );
  const [note, setNote] = useState("");

  const displayedRows =
    activeTab === primaryTable ? primaryRows : allTables[activeTab] || [];
  const totalRowsAcrossAll = tableNames.reduce(
    (sum, name) => sum + (allTables[name]?.length || 0),
    primaryTable && !(primaryTable in allTables) ? primaryRows.length : 0
  );

  const columns = Array.from(
    new Set(displayedRows.flatMap((r) => Object.keys(r)))
  );

  const toggleRow = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
    );
  };

  return (
    <ConfirmationCard
      accent="amber"
      title={
        pausePrompt.kind === "handoff"
          ? "Manual Handoff in BrowserOS neo"
          : pausePrompt.kind === "error"
            ? "Playbook Paused on Error"
            : `Review Before Continuing (${totalRowsAcrossAll} total row${totalRowsAcrossAll === 1 ? "" : "s"})`
      }
      subtitle={pausePrompt.message}
      actions={
        <>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onResume({ approved: false })}
          >
            Abort Run
          </Button>
          <Button
            size="sm"
            onClick={() =>
              onResume({
                approved: true,
                selectedRowIndices:
                  primaryRows.length > 0 ? selectedIndices : undefined,
                note: note.trim() || undefined,
              })
            }
          >
            <CheckIcon className="size-3.5" />
            <span>
              {pausePrompt.kind === "handoff"
                ? "Done — Resume Loop"
                : primaryRows.length > 0
                  ? `Approve ${selectedIndices.length}/${primaryRows.length} & Continue`
                  : "Continue Anyway"}
            </span>
          </Button>
        </>
      }
    >
      {/* Table Switcher Tabs */}
      {tableNames.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {tableNames.map((tName) => {
              const count = allTables[tName]?.length || 0;
              const isSelected = activeTab === tName;
              return (
                <button
                  key={tName}
                  type="button"
                  onClick={() => setActiveTab(tName)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 font-tech text-[10px] transition-colors cursor-pointer",
                    isSelected
                      ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] border-[var(--fg-primary)] font-medium"
                      : "border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                  )}
                >
                  {tName} ({count})
                </button>
              );
            })}
          </div>

          {activeTab === primaryTable && primaryRows.length > 0 && (
            <div className="flex items-center gap-2 font-tech text-[10px] text-[var(--fg-muted)]">
              <button
                type="button"
                onClick={() =>
                  setSelectedIndices(primaryRows.map((_, i) => i))
                }
                className="hover:text-[var(--fg-primary)] cursor-pointer"
              >
                Select all
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={() => setSelectedIndices([])}
                className="hover:text-[var(--fg-primary)] cursor-pointer"
              >
                None
              </button>
            </div>
          )}
        </div>
      )}

      {/* Real Structured Data Table Preview */}
      {displayedRows.length > 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] max-h-72 overflow-auto">
          <table className="w-full border-collapse text-left font-tech text-[11px]">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
              <tr>
                {activeTab === primaryTable && <th className="w-8 px-2.5 py-2" />}
                {columns.map((col) => (
                  <th key={col} className="px-2.5 py-2 font-medium whitespace-nowrap">
                    {col.replace(/_/g, " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {displayedRows.map((row, idx) => {
                const isPrimary = activeTab === primaryTable;
                const checked = isPrimary && selectedIndices.includes(idx);
                return (
                  <tr
                    key={idx}
                    onClick={() => isPrimary && toggleRow(idx)}
                    className={cn(
                      "transition-colors",
                      isPrimary && "cursor-pointer hover:bg-[var(--bg-pill)]",
                      isPrimary && !checked && "opacity-45"
                    )}
                  >
                    {isPrimary && (
                      <td className="px-2.5 py-2 align-top">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRow(idx)}
                          onClick={(e) => e.stopPropagation()}
                          className="accent-[var(--fg-primary)]"
                        />
                      </td>
                    )}
                    {columns.map((col) => (
                      <td
                        key={col}
                        className="px-2.5 py-2 align-top text-[var(--fg-secondary)] max-w-[220px]"
                      >
                        {renderCellValue(row[col])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
          <div className="flex items-center gap-2 font-tech text-[11px] text-amber-400">
            <AlertTriangleIcon className="size-3.5 shrink-0" />
            <span>
              {activeTab
                ? `No rows accumulated in ${activeTab} yet.`
                : "No table rows were accumulated by earlier steps."}
            </span>
          </div>

          {pausePrompt.stepSummaries && pausePrompt.stepSummaries.length > 0 && (
            <div className="space-y-1 font-tech text-[10px] text-[var(--fg-secondary)]">
              <div className="uppercase tracking-wider text-[var(--fg-muted)]">
                Captured Step Outputs:
              </div>
              {pausePrompt.stepSummaries.map((s) => (
                <div key={s.key} className="truncate">
                  · <strong className="text-[var(--fg-primary)]">{s.key}</strong>:{" "}
                  {s.summary}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional instruction note for remaining steps (e.g. skip company X)..."
        className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-strong)] focus:outline-none"
      />
    </ConfirmationCard>
  );
}

export function PlaybookLiveRunCard({
  run,
  onResume,
  onStop,
}: {
  run: PlaybookRunItem;
  onResume: (payload: {
    approved: boolean;
    selectedRowIndices?: number[];
    note?: string;
  }) => void;
  onStop: () => void;
}) {
  const isRunning = run.status === "running" || run.status === "queued_browser";
  const isPaused = run.status === "paused";
  const tableSummary = Object.entries(run.tables)
    .map(([k, v]) => `${k}: ${v.length}`)
    .join(" · ");

  const progressText =
    run.cursor.iteration && run.cursor.totalIterations
      ? `Iteration ${run.cursor.iteration}/${run.cursor.totalIterations}${tableSummary ? ` · ${tableSummary}` : ""}`
      : run.cursor.currentStepLabel || run.status.toUpperCase();

  return (
    <div className="space-y-2.5 animate-studio-reveal">
      <CheckpointDivider
        label={`Playbook /${run.playbookSlug} · ${run.status}`}
      />

      <PlanCard
        title={run.playbookTitle}
        description={progressText}
        isStreaming={isRunning}
        defaultOpen={isRunning || isPaused}
        badge={
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-tech text-[9px] uppercase border",
              isRunning
                ? "border-[var(--border-strong)] text-[var(--fg-primary)]"
                : isPaused
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                  : run.status === "done"
                    ? "border-emerald-500/30 text-emerald-400"
                    : "border-red-500/30 text-red-400"
            )}
          >
            {run.status}
          </span>
        }
        footer={
          isRunning || isPaused ? (
            <div className="flex items-center justify-between font-tech text-[10px] text-[var(--fg-muted)]">
              <span>
                Steps: {run.cursor.completedSteps} · Dedupe cache: {run.dedupeCount}
              </span>
              <Button size="sm" variant="destructive" onClick={onStop}>
                <SquareIcon className="size-2.5 fill-current" />
                <span>Stop Run</span>
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="max-h-32 overflow-y-auto space-y-1 font-tech text-[11px] text-[var(--fg-secondary)]">
          {run.cursor.logs.slice(-8).map((line, i) => (
            <div key={i} className="truncate">
              · {line}
            </div>
          ))}
        </div>

        {run.errorText && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 font-tech text-[11px] text-red-400">
            {run.errorText}
          </div>
        )}
      </PlanCard>

      {isPaused && run.pausePrompt && (
        <PauseDecisionCard
          key={`${run.pausePrompt.blockId}-${run.pausePrompt.rows?.length ?? 0}`}
          pausePrompt={run.pausePrompt}
          onResume={onResume}
        />
      )}
    </div>
  );
}

