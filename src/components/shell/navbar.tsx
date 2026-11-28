"use client";

import React from "react";
import {
  DatabaseIcon,
  EyeOffIcon,
  ExternalLinkIcon,
  FolderIcon,
  Loader2Icon,
  PanelLeftIcon,
  RefreshCwIcon,
} from "lucide-react";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import type {
  BrowserOsStatus,
  ProjectItem,
  SessionItem,
} from "@/lib/daemon-client";

export function Navbar({
  sidebarOpen,
  onToggleSidebar,
  activeSession,
  activeProject,
  memoryCount,
  onOpenMemory,
  theme,
  onThemeChange,
  daemonOnline,
  browserOsStatus,
  browserOsBusy,
  onOpenBrowserOs,
  onReconnectBrowserOs,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  activeSession: SessionItem | null;
  activeProject: ProjectItem | null;
  memoryCount: number;
  onOpenMemory: () => void;
  theme: "dark" | "light";
  onThemeChange: (t: "dark" | "light") => void;
  daemonOnline: boolean;
  browserOsStatus: BrowserOsStatus;
  browserOsBusy: boolean;
  onOpenBrowserOs: () => void;
  onReconnectBrowserOs: () => void;
}) {
  return (
    <header className="sticky top-0 z-20 h-14 px-4 md:px-6 flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/85 backdrop-blur-md">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle sidebar"
          className="inline-flex size-8 items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer shrink-0"
        >
          <PanelLeftIcon className="size-3.5" />
        </button>

        {!sidebarOpen && (
          <span className="font-editorial text-2xl tracking-tight leading-none text-[var(--fg-primary)] shrink-0">
            Mine
          </span>
        )}

        {activeSession && (
          <div className="hidden sm:flex items-center gap-2 min-w-0 font-tech text-[11px] text-[var(--fg-muted)]">
            {activeProject && (
              <>
                <span className="inline-flex items-center gap-1 text-[var(--fg-secondary)] truncate max-w-[140px]">
                  <FolderIcon className="size-3 shrink-0" />
                  <span className="truncate">{activeProject.name}</span>
                </span>
                <span>/</span>
              </>
            )}
            <span className="truncate max-w-[240px] text-[var(--fg-primary)]">
              {activeSession.title}
            </span>
            {activeSession.incognito && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[9px] uppercase tracking-wider text-[var(--fg-secondary)]">
                <EyeOffIcon className="size-2.5" />
                INCOGNITO
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 font-tech text-[11px]">
        {/* Daemon offline indicator */}
        {!daemonOnline && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[10px] text-red-400">
            <span className="size-1.5 rounded-full bg-red-400" />
            DAEMON OFFLINE
          </span>
        )}

        {/* BrowserOS neo Status Pill + Portal Hover Card */}
        <HoverCard openDelay={40} closeDelay={180}>
          <HoverCardTrigger>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] px-3 py-1 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer"
            >
              <span
                className={`size-1.5 rounded-full ${
                  browserOsStatus.activeOwner
                    ? "bg-amber-400 text-amber-400 status-dot-live"
                    : browserOsStatus.connected
                      ? "bg-emerald-400 text-emerald-400 status-dot-live"
                      : "bg-[var(--fg-muted)]"
                }`}
              />
              <span className="hidden md:inline">BROWSEROS</span>
              <span className="text-[10px] text-[var(--fg-muted)]">
                {browserOsStatus.connected
                  ? browserOsStatus.activeOwner
                    ? "BUSY"
                    : `${browserOsStatus.toolCount}T`
                  : "OFF"}
              </span>
            </button>
          </HoverCardTrigger>

          <HoverCardContent side="bottom" align="end" width={295}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                  BrowserOS neo MCP
                </span>
                <span
                  className={`font-tech text-[10px] ${
                    browserOsStatus.connected
                      ? "text-emerald-400"
                      : "text-[var(--fg-muted)]"
                  }`}
                >
                  {browserOsStatus.connected
                    ? `CONNECTED (${browserOsStatus.toolCount} TOOLS)`
                    : "OFFLINE"}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-tech text-[10px] text-[var(--fg-secondary)] truncate">
                {browserOsStatus.mcpUrl}
              </div>

              {browserOsStatus.activeOwner && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 font-tech text-[10px] text-amber-400">
                  In use by: {browserOsStatus.activeOwner.label}
                  {browserOsStatus.queuedOwners.length > 0
                    ? ` · ${browserOsStatus.queuedOwners.length} queued`
                    : ""}
                </div>
              )}

              {!browserOsStatus.connected && browserOsStatus.lastError && (
                <div className="font-tech text-[10px] text-[var(--fg-muted)] line-clamp-2">
                  {browserOsStatus.lastError}
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={browserOsBusy}
                  onClick={onOpenBrowserOs}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] py-1.5 font-tech text-[10px] font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {browserOsBusy ? (
                    <Loader2Icon className="size-3 animate-spin" />
                  ) : (
                    <ExternalLinkIcon className="size-3" />
                  )}
                  <span>
                    {browserOsStatus.connected ? "OPENED" : "OPEN BROWSEROS"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={browserOsBusy}
                  onClick={onReconnectBrowserOs}
                  aria-label="Reconnect BrowserOS"
                  className="inline-flex size-7 items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCwIcon
                    className={`size-3 ${browserOsBusy ? "animate-spin" : ""}`}
                  />
                </button>
              </div>
            </div>
          </HoverCardContent>
        </HoverCard>

        {/* Episodic Memory Ledger Trigger */}
        <button
          type="button"
          onClick={onOpenMemory}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] px-3 py-1 text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer"
        >
          <DatabaseIcon className="size-3" />
          <span className="hidden sm:inline">
            MEMORY [{String(memoryCount).padStart(2, "0")}]
          </span>
        </button>

        {/* View-Transition Theme Toggler */}
        <AnimatedThemeToggler
          theme={theme}
          onThemeChange={onThemeChange}
          variant="circle"
          duration={900}
        />
      </div>
    </header>
  );
}