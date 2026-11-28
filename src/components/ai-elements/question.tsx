"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function QuestionCard({
  prompt,
  description,
  options = [],
  selectionMode = "single",
  placeholder = "Add optional details...",
  submitLabel = "Continue",
  onSubmit,
  className,
}: {
  prompt: string;
  description?: string;
  options?: string[];
  selectionMode?: "single" | "multiple";
  placeholder?: string;
  submitLabel?: string;
  onSubmit: (response: { selected: string[]; text: string }) => void;
  className?: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");

  const toggle = (value: string) => {
    setSelected((previous) => {
      if (selectionMode === "single") {
        return previous.includes(value) ? [] : [value];
      }
      return previous.includes(value)
        ? previous.filter((item) => item !== value)
        : [...previous, value];
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (selected.length > 0 || text.trim()) {
          onSubmit({ selected, text: text.trim() });
        }
      }}
      className={cn(
        "rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-3",
        className
      )}
    >
      <div>
        <p className="text-sm font-medium text-[var(--fg-primary)]">{prompt}</p>
        {description && (
          <p className="font-tech text-[11px] text-[var(--fg-secondary)] mt-0.5">
            {description}
          </p>
        )}
      </div>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => toggle(option)}
              aria-pressed={selected.includes(option)}
              className={cn(
                "rounded-full border px-3 py-1 font-tech text-xs transition-colors cursor-pointer",
                selected.includes(option)
                  ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] border-[var(--fg-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
              )}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <textarea
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-strong)] focus:outline-none"
      />
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={selected.length === 0 && !text.trim()}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
