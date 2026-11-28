"use client";

import React, { useState } from "react";
import {
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FolderOpenIcon,
  ImageIcon,
  XIcon,
} from "lucide-react";
import { ArtifactImage } from "./image";
import { DAEMON_URL, daemonApi, type ArtifactRef } from "@/lib/daemon-client";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function ArtifactCard({
  sessionId,
  artifact,
}: {
  sessionId: string;
  artifact: ArtifactRef;
}) {
  const isImage = artifact.mimeType.startsWith("image/");
  const isPdf = artifact.mimeType === "application/pdf";
  const isText =
    artifact.mimeType.startsWith("text/") ||
    artifact.mimeType.includes("json") ||
    artifact.mimeType.includes("xml");

  const [previewOpen, setPreviewOpen] = useState(isImage);
  const [textPreview, setTextPreview] = useState<string | null>(null);

  const fullUrl = `${DAEMON_URL}${artifact.url}`;
  const downloadUrl = `${fullUrl}?download=1`;

  const togglePreview = async () => {
    const next = !previewOpen;
    setPreviewOpen(next);
    if (next && isText && textPreview === null) {
      try {
        const res = await fetch(fullUrl);
        const raw = await res.text();
        setTextPreview(raw.slice(0, 6000));
      } catch {
        setTextPreview("Unable to load preview.");
      }
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2.5 min-w-0">
          {isImage ? (
            <ImageIcon className="size-4 text-[var(--fg-secondary)] shrink-0" />
          ) : (
            <FileTextIcon className="size-4 text-[var(--fg-secondary)] shrink-0" />
          )}
          <div className="min-w-0">
            <div className="font-tech text-xs font-medium text-[var(--fg-primary)] truncate">
              {artifact.filename}
            </div>
            <div className="font-tech text-[10px] text-[var(--fg-muted)] truncate">
              {artifact.relativePath} · {formatBytes(artifact.sizeBytes)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 font-tech text-[10px] shrink-0">
          {(isImage || isPdf || isText) && (
            <button
              type="button"
              onClick={togglePreview}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              {previewOpen ? <XIcon className="size-3" /> : <EyeIcon className="size-3" />}
              <span>{previewOpen ? "HIDE" : "PREVIEW"}</span>
            </button>
          )}
          <a
            href={downloadUrl}
            download={artifact.filename}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <DownloadIcon className="size-3" />
            <span className="hidden sm:inline">SAVE</span>
          </a>
          <button
            type="button"
            title="Reveal in Windows Explorer"
            onClick={() =>
              daemonApi.revealArtifact(sessionId, artifact.relativePath).catch(() => {})
            }
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <FolderOpenIcon className="size-3" />
            <span className="hidden sm:inline">EXPLORER</span>
          </button>
        </div>
      </div>

      {previewOpen && (
        <div className="p-3 bg-[var(--bg-canvas)]">
          {isImage && <ArtifactImage src={fullUrl} alt={artifact.filename} />}
          {isPdf && (
            <iframe
              src={fullUrl}
              title={artifact.filename}
              className="w-full h-[460px] rounded-xl border border-[var(--border-hairline)] bg-white"
            />
          )}
          {isText && (
            <pre className="max-h-72 overflow-auto rounded-xl border border-[var(--border-hairline)] p-3 font-tech text-[11px] leading-5 text-[var(--fg-secondary)] whitespace-pre-wrap m-0">
              {textPreview ?? "Loading..."}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}