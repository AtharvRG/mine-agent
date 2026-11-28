"use client";

import React from "react";
import { cn } from "@/lib/utils";

export function ArtifactImage({
  src,
  base64,
  mediaType = "image/png",
  alt = "Generated visual",
  className,
}: {
  src?: string;
  base64?: string;
  mediaType?: string;
  alt?: string;
  className?: string;
}) {
  const resolvedSrc = src || (base64 ? `data:${mediaType};base64,${base64}` : "");
  if (!resolvedSrc) return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolvedSrc}
      alt={alt}
      className={cn(
        "h-auto max-h-[420px] max-w-full rounded-xl border border-[var(--border-hairline)] object-contain bg-[var(--bg-canvas)]",
        className
      )}
    />
  );
}