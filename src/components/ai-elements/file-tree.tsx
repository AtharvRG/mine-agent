"use client";

import React, { useState } from "react";
import {
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  FolderOpenIcon,
} from "lucide-react";
import type { WorkspaceNode } from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

function TreeRow({
  node,
  depth,
  selectedPath,
  onSelect,
}: {
  node: WorkspaceNode;
  depth: number;
  selectedPath?: string;
  onSelect?: (node: WorkspaceNode) => void;
}) {
  const [open, setOpen] = useState(depth < 1);
  const selected = selectedPath === node.relativePath;

  if (node.type === "folder") {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className="w-full flex items-center gap-1.5 rounded-lg py-1 pr-2 text-left font-tech text-xs text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] cursor-pointer"
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 text-[var(--fg-muted)] transition-transform shrink-0",
              open && "rotate-90"
            )}
          />
          {open ? (
            <FolderOpenIcon className="size-3.5 text-[var(--fg-secondary)] shrink-0" />
          ) : (
            <FolderIcon className="size-3.5 text-[var(--fg-secondary)] shrink-0" />
          )}
          <span className="truncate">{node.name}</span>
        </button>
        {open &&
          node.children?.map((child) => (
            <TreeRow
              key={child.relativePath}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              onSelect={onSelect}
            />
          ))}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect?.(node)}
      style={{ paddingLeft: `${depth * 14 + 26}px` }}
      className={cn(
        "w-full flex items-center justify-between gap-2 rounded-lg py-1 pr-2.5 text-left font-tech text-xs transition-colors cursor-pointer",
        selected
          ? "bg-[var(--bg-pill)] text-[var(--fg-primary)] font-medium"
          : "text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)]"
      )}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <FileIcon className="size-3.5 text-[var(--fg-muted)] shrink-0" />
        <span className="truncate">{node.name}</span>
      </span>
      {node.sizeBytes !== undefined && (
        <span className="text-[10px] text-[var(--fg-muted)] shrink-0">
          {node.sizeBytes < 1024
            ? `${node.sizeBytes}B`
            : `${(node.sizeBytes / 1024).toFixed(1)}K`}
        </span>
      )}
    </button>
  );
}

export function WorkspaceFileTree({
  nodes,
  selectedPath,
  onSelect,
  className,
}: {
  nodes: WorkspaceNode[];
  selectedPath?: string;
  onSelect?: (node: WorkspaceNode) => void;
  className?: string;
}) {
  if (nodes.length === 0) {
    return (
      <div className="p-6 text-center font-tech text-xs text-[var(--fg-muted)]">
        Workspace is empty. Run a Python, Go, or Typst task to generate artifacts here.
      </div>
    );
  }

  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 space-y-0.5",
        className
      )}
    >
      {nodes.map((n) => (
        <TreeRow
          key={n.relativePath}
          node={n}
          depth={0}
          selectedPath={selectedPath}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}