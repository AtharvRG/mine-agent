"use client";

import React from "react";
import {
  FileCode2Icon,
  FileJsonIcon,
  FileTextIcon,
  ImageIcon,
  PaperclipIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface AttachmentChipItem {
  id: string;
  filename: string;
  mimeType?: string;
  sizeBytes?: number;
  badge?: string;
}

function getFileIcon(filename: string, mime?: string) {
  const lower = filename.toLowerCase();
  if (mime?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif)$/.test(lower)) {
    return ImageIcon;
  }
  if (mime?.startsWith("video/") || /\.(mp4|mov|webm)$/.test(lower)) {
    return VideoIcon;
  }
  if (lower.endsWith(".json")) return FileJsonIcon;
  if (lower.endsWith(".xml") || lower.endsWith(".py") || lower.endsWith(".go")) {
    return FileCode2Icon;
  }
  if (/\.(pdf|txt|md|csv)$/.test(lower)) return FileTextIcon;
  return PaperclipIcon;
}

export function AttachmentsBar({
  items,
  onRemove,
  className,
}: {
  items: AttachmentChipItem[];
  onRemove?: (id: string) => void;
  className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 mb-2.5", className)}>
      {items.map((item) => {
        const Icon = getFileIcon(item.filename, item.mimeType);
        return (
          <div
            key={item.id}
            className="group inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 font-tech text-[11px] text-[var(--fg-primary)] max-w-[220px]"
          >
            <Icon className="size-3 shrink-0 text-[var(--fg-secondary)]" />
            <span className="truncate">{item.filename}</span>
            {item.badge && (
              <span className="text-[9px] text-[var(--fg-muted)] shrink-0">
                {item.badge}
              </span>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(item.id);
                }}
                aria-label={`Remove ${item.filename}`}
                className="ml-0.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer shrink-0"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}