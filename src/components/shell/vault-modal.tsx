"use client";

import React, { useRef, useState } from "react";
import {
  CheckIcon,
  FileTextIcon,
  FolderIcon,
  Loader2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  daemonApi,
  type ProjectItem,
  type SessionItem,
  type VaultFileItem,
} from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function VaultModal({
  open,
  onOpenChange,
  files,
  selectedFileIds,
  activeProject,
  onToggleFile,
  onFilesChanged,
  onProjectsChanged,
  onSessionsChanged,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  files: VaultFileItem[];
  selectedFileIds: string[];
  activeProject: ProjectItem | null;
  onToggleFile: (fileId: string) => void;
  onFilesChanged: (files: VaultFileItem[]) => void;
  onProjectsChanged: (projects: ProjectItem[]) => void;
  onSessionsChanged: (sessions: SessionItem[]) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      let latest = files;
      for (const f of Array.from(fileList)) {
        const res = await daemonApi.uploadVaultFile(f);
        latest = res.files;
      }
      onFilesChanged(latest);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (id: string) => {
    setErrorMsg(null);
    const res = await daemonApi.deleteVaultFile(id);
    onFilesChanged(res.files);
    onProjectsChanged(res.projects);
    onSessionsChanged(res.sessions);
  };

  const handleToggleProjectDefault = async (fileId: string) => {
    if (!activeProject) return;
    const exists = activeProject.vaultFileIds.includes(fileId);
    const nextIds = exists
      ? activeProject.vaultFileIds.filter((id) => id !== fileId)
      : [...activeProject.vaultFileIds, fileId];
    const res = await daemonApi.setProjectVault(activeProject.id, nextIds);
    onProjectsChanged(res.projects);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-editorial text-2xl text-[var(--fg-primary)]">
              Personal Context Vault
            </h2>
            <p className="font-tech text-[11px] text-[var(--fg-secondary)] mt-0.5">
              Strict allowlist · Unchecked files do not exist to the agent ({selectedFileIds.length} attached)
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.md,.xml,.json,.csv,.pdf"
              onChange={(e) => handleUpload(e.target.files)}
              className="hidden"
            />
            <Button
              size="sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <UploadIcon className="size-3.5" />
              )}
              <span>Upload</span>
            </Button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="p-1.5 text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mx-5 mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 font-tech text-[11px] text-red-400">
            {errorMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-2">
          {files.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-10 text-center space-y-2">
              <FileTextIcon className="size-6 mx-auto text-[var(--fg-muted)]" />
              <p className="text-sm text-[var(--fg-primary)]">
                Vault is empty
              </p>
              <p className="font-tech text-[11px] text-[var(--fg-muted)]">
                Upload resumes, profile JSON/XML, notes, or PDFs. Small files (&lt;12 KB) inject verbatim; large PDFs chunk &amp; index locally with PyMuPDF + Granite-R2.
              </p>
            </div>
          ) : (
            files.map((f) => {
              const checked = selectedFileIds.includes(f.id);
              const inProject = activeProject?.vaultFileIds.includes(f.id) ?? false;

              return (
                <div
                  key={f.id}
                  onClick={() => onToggleFile(f.id)}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer",
                    checked
                      ? "border-[var(--fg-primary)] bg-[var(--bg-pill)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className={cn(
                        "inline-flex size-4 items-center justify-center rounded border shrink-0 transition-colors",
                        checked
                          ? "bg-[var(--fg-primary)] border-[var(--fg-primary)] text-[var(--bg-canvas)]"
                          : "border-[var(--border-strong)]"
                      )}
                    >
                      {checked && <CheckIcon className="size-3 stroke-[2.5]" />}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[var(--fg-primary)] truncate">
                          {f.filename}
                        </span>
                        <span className="font-tech text-[9px] uppercase rounded-full border border-[var(--border-hairline)] px-1.5 py-0.5 text-[var(--fg-muted)] shrink-0">
                          {f.isChunked
                            ? `${f.chunkCount} CHUNKS`
                            : "VERBATIM"}
                        </span>
                      </div>
                      <div className="font-tech text-[10px] text-[var(--fg-muted)] truncate mt-0.5">
                        {fmtSize(f.sizeBytes)} · {f.summary || "Indexed file"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeProject && (
                      <button
                        type="button"
                        title={`Pre-check automatically for all chats in "${activeProject.name}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleProjectDefault(f.id);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-tech text-[9px] cursor-pointer transition-colors",
                          inProject
                            ? "border-[var(--fg-primary)] bg-[var(--fg-primary)] text-[var(--bg-canvas)]"
                            : "border-[var(--border-hairline)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                        )}
                      >
                        <FolderIcon className="size-2.5" />
                        <span>PROJECT</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(f.id);
                      }}
                      className="p-1 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
                      aria-label="Delete Vault file"
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between font-tech text-[10px] text-[var(--fg-muted)]">
          <span>Supported: .txt · .md · .xml · .json · .csv · .pdf</span>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}