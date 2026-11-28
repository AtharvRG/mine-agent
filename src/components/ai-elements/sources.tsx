"use client";

import React from "react";
import { BookOpenIcon, ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export function Sources({
  className,
  ...props
}: React.ComponentProps<typeof Collapsible>) {
  return (
    <Collapsible className={cn("my-2 text-xs", className)} {...props} />
  );
}

export function SourcesTrigger({
  count,
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsibleTrigger> & { count: number }) {
  return (
    <CollapsibleTrigger
      className={cn(
        "group inline-flex items-center gap-1.5 font-tech text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer",
        className
      )}
      {...props}
    >
      {children ?? (
        <>
          <BookOpenIcon className="size-3" />
          <span>{count} source{count === 1 ? "" : "s"}</span>
          <ChevronDownIcon className="size-3 transition-transform group-data-[state=open]:rotate-180" />
        </>
      )}
    </CollapsibleTrigger>
  );
}

export function SourcesContent({
  className,
  ...props
}: React.ComponentProps<typeof CollapsibleContent>) {
  return (
    <CollapsibleContent
      className={cn("mt-2 flex flex-wrap gap-1.5", className)}
      {...props}
    />
  );
}

export function Source({
  href,
  title,
  number,
}: {
  href: string;
  title: string;
  number?: string;
}) {
  let domain = title;
  try {
    domain = new URL(href).hostname.replace(/^www\./, "");
  } catch {
    // keep title
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 font-tech text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] transition-colors max-w-[240px]"
    >
      {number && <span className="text-[var(--fg-muted)]">[{number}]</span>}
      <span className="truncate">{domain}</span>
      <ExternalLinkIcon className="size-2.5 shrink-0 opacity-60" />
    </a>
  );
}