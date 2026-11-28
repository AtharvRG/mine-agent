"use client";

import React, { useMemo, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  FilmIcon,
  PinIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { ModelEntry, ProviderProfile } from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

export function ModelSelector({
  activeProfile,
  selectedModelId,
  onSelectModel,
  onOpenSettings,
}: {
  activeProfile: ProviderProfile | null;
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  onOpenSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showUtility, setShowUtility] = useState(false);

  const models = useMemo(() => activeProfile?.models || [], [activeProfile]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models
      .filter((m) => (showUtility ? true : !m.isUtility))
      .filter((m) => (!q ? true : m.id.toLowerCase().includes(q)))
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [models, query, showUtility]);

  const currentModel: ModelEntry | undefined = models.find(
    (m) => m.id === selectedModelId
  );

  const shortLabel = selectedModelId
    ? selectedModelId.split("/").pop() || selectedModelId
    : activeProfile
      ? "Select model"
      : "Configure Provider";

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!activeProfile) {
            onOpenSettings();
          } else {
            setOpen(true);
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-tech text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] transition-colors duration-150 cursor-pointer max-w-[220px]"
      >
        <span className="truncate">{shortLabel}</span>
        {currentModel?.visionImg && (
          <EyeIcon className="size-3 shrink-0 text-[var(--fg-muted)]" />
        )}
        <ChevronDownIcon className="size-3 shrink-0 opacity-70" />
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center gap-2.5">
            <SearchIcon className="size-4 text-[var(--fg-muted)] shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search models in ${activeProfile?.name || "provider"}...`}
              className="flex-1 bg-transparent text-sm text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="inline-flex items-center gap-1 font-tech text-[10px] uppercase tracking-wider text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] px-2 py-1 rounded-full border border-[var(--border-hairline)] cursor-pointer"
            >
              <Settings2Icon className="size-3" />
              <span>Edit</span>
            </button>
          </div>

          <div className="px-4 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between font-tech text-[10px] text-[var(--fg-muted)]">
            <span>
              {activeProfile?.name} · {activeProfile?.effectiveRpm} RPM CAP ({activeProfile?.apiKeyCount} KEY{activeProfile?.apiKeyCount === 1 ? "" : "S"})
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showUtility}
                onChange={(e) => setShowUtility(e.target.checked)}
                className="accent-[var(--fg-primary)]"
              />
              <span>Utility models</span>
            </label>
          </div>

          <div className="max-h-[380px] overflow-y-auto p-2 space-y-0.5">
            {filtered.length === 0 ? (
              <div className="py-10 text-center font-tech text-xs text-[var(--fg-muted)]">
                No matching models. Open Settings to add model IDs or fetch `/models`.
              </div>
            ) : (
              filtered.map((m) => {
                const active = m.id === selectedModelId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectModel(m.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors cursor-pointer",
                      active
                        ? "bg-[var(--bg-pill)] text-[var(--fg-primary)]"
                        : "text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)]"
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {m.pinned && (
                        <PinIcon className="size-3 shrink-0 text-[var(--fg-muted)]" />
                      )}
                      <span className="font-tech text-xs truncate">{m.id}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.visionImg && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border-hairline)] px-1.5 py-0.5 font-tech text-[9px] text-[var(--fg-secondary)]">
                          <EyeIcon className="size-2.5" />
                          IMG
                        </span>
                      )}
                      {m.visionVid && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border-hairline)] px-1.5 py-0.5 font-tech text-[9px] text-[var(--fg-secondary)]">
                          <FilmIcon className="size-2.5" />
                          VID
                        </span>
                      )}
                      {active && (
                        <CheckIcon className="size-3.5 text-[var(--fg-primary)]" />
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}