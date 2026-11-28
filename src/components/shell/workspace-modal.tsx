"use client";

import React, { useEffect, useState } from "react";
import { FolderOpenIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { WorkspaceFileTree } from "@/components/ai-elements/file-tree";
import { ArtifactCard } from "@/components/ai-elements/artifact";
import {
  daemonApi,
  type ArtifactRef,
  type WorkspaceNode,
} from "@/lib/daemon-client";

export function WorkspaceModal({
  open,
  onOpenChange,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sessionId: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && sessionId ? (
        <WorkspaceModalBody sessionId={sessionId} onClose={() => onOpenChange(false)} />
      ) : null}
    </Dialog>
  );
}

function WorkspaceModalBody({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const [tree, setTree] = useState<WorkspaceNode[]>([]);
  const [selected, setSelected] = useState<WorkspaceNode | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    daemonApi
      .getWorkspaceTree(sessionId)
      .then((res) => {
        if (active) setTree(res.tree);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionId, refreshTick]);

  const selectedArtifact: ArtifactRef | null =
    selected && selected.type === "file" && selected.url
      ? {
          id: selected.relativePath,
          filename: selected.name,
          relativePath: selected.relativePath,
          mimeType: selected.mimeType || "application/octet-stream",
          sizeBytes: selected.sizeBytes || 0,
          url: selected.url,
        }
      : null;

  return (
    <DialogContent className="max-w-4xl">
      <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <FolderOpenIcon className="size-4 text-[var(--fg-secondary)]" />
          <h2 className="font-editorial text-xl text-[var(--fg-primary)]">
            Session Workspace
          </h2>
          <span className="font-tech text-[10px] text-[var(--fg-muted)]">
            ./workspace/{sessionId.slice(0, 8)}...
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            className="p-1.5 text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
            title="Refresh tree"
          >
            <RefreshCwIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-4 p-5 overflow-y-auto">
        <WorkspaceFileTree
          nodes={tree}
          selectedPath={selected?.relativePath}
          onSelect={setSelected}
        />

        <div>
          {selectedArtifact ? (
            <ArtifactCard sessionId={sessionId} artifact={selectedArtifact} />
          ) : (
            <div className="h-full min-h-[200px] rounded-2xl border border-dashed border-[var(--border-hairline)] flex items-center justify-center font-tech text-xs text-[var(--fg-muted)]">
              Select a file from the workspace tree to preview or open in Explorer.
            </div>
          )}
        </div>
      </div>
    </DialogContent>
  );
}