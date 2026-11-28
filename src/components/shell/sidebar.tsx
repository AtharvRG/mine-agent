"use client";

import React, { useState } from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EyeOffIcon,
  FolderIcon,
  FolderPlusIcon,
  LayersIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  Trash2Icon,
  WorkflowIcon,
  CheckIcon,
  XIcon,
} from "lucide-react";
import type { ProjectItem, SessionItem } from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

function RunDot({ status }: { status: SessionItem["activeRunStatus"] }) {
  if (!status) return null;
  if (status === "running") {
    return (
      <span
        title="Playbook running"
        className="size-1.5 rounded-full bg-[var(--fg-primary)] animate-pulse shrink-0"
      />
    );
  }
  if (status === "paused" || status === "queued_browser") {
    return (
      <span
        title={status === "paused" ? "Waiting confirmation" : "Queued for BrowserOS"}
        className="size-1.5 rounded-full bg-amber-400 shrink-0"
      />
    );
  }
  return null;
}

export function Sidebar({
  open,
  projects,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onRenameSession,
  onDeleteSession,
  onOpenSettings,
  onOpenVault,
  onOpenPlaybooks,
  vaultCount,
  playbookCount,
}: {
  open: boolean;
  projects: ProjectItem[];
  sessions: SessionItem[];
  activeSessionId: string | null;
  vaultCount: number;
  playbookCount: number;
  onSelectSession: (id: string) => void;
  onNewChat: (opts?: { projectId?: string | null; incognito?: boolean }) => void;
  onCreateProject: (name: string) => Promise<void>;
  onRenameProject: (id: string, name: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onOpenSettings: () => void;
  onOpenVault: () => void;
  onOpenPlaybooks: () => void;
}) {
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  const standaloneSessions = sessions.filter((s) => !s.projectId);

  const toggleProject = (id: string) =>
    setExpandedProjects((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    await onCreateProject(newProjectName.trim());
    setNewProjectName("");
    setCreatingProject(false);
  };

  const renderSessionRow = (s: SessionItem, nested = false) => {
    const active = s.id === activeSessionId;
    const isEditing = editingId === `s:${s.id}`;

    if (isEditing) {
      return (
        <form
          key={s.id}
          onSubmit={async (e) => {
            e.preventDefault();
            if (editingText.trim()) await onRenameSession(s.id, editingText.trim());
            setEditingId(null);
          }}
          className={cn(
            "flex items-center gap-1 px-2 py-1",
            nested && "pl-6"
          )}
        >
          <input
            autoFocus
            value={editingText}
            onChange={(e) => setEditingText(e.target.value)}
            className="flex-1 min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs text-[var(--fg-primary)] focus:outline-none"
          />
          <button type="submit" className="p-0.5 text-[var(--fg-primary)] cursor-pointer">
            <CheckIcon className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setEditingId(null)}
            className="p-0.5 text-[var(--fg-muted)] cursor-pointer"
          >
            <XIcon className="size-3" />
          </button>
        </form>
      );
    }

    return (
      <div
        key={s.id}
        className={cn(
          "group flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-1.5 text-xs transition-colors cursor-pointer",
          nested && "pl-6",
          active
            ? "bg-[var(--bg-pill)] text-[var(--fg-primary)] font-medium"
            : "text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)]"
        )}
        onClick={() => onSelectSession(s.id)}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {s.incognito ? (
            <EyeOffIcon className="size-3 shrink-0 text-[var(--fg-muted)]" />
          ) : (
            <MessageSquareIcon className="size-3 shrink-0 text-[var(--fg-muted)]" />
          )}
          <span className="truncate">{s.title}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <RunDot status={s.activeRunStatus} />
          <div className="hidden group-hover:flex items-center gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setEditingId(`s:${s.id}`);
                setEditingText(s.title);
              }}
              className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              aria-label="Rename chat"
            >
              <PencilIcon className="size-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteSession(s.id);
              }}
              className="p-1 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
              aria-label="Delete chat"
            >
              <Trash2Icon className="size-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-hidden={!open}
      className={cn(
        "shrink-0 h-screen sticky top-0 border-r bg-[var(--bg-elevated)]/60 flex flex-col select-none overflow-hidden transition-[width,opacity,border-color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]",
        open
          ? "w-[264px] opacity-100 border-[var(--border-hairline)]"
          : "w-0 opacity-0 border-transparent pointer-events-none"
      )}
    >
      <div className="w-[264px] h-full flex flex-col">
      {/* Brand + New Chat */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-hairline)]">
        <span className="font-editorial text-2xl tracking-tight leading-none text-[var(--fg-primary)]">
          Mine
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="New Incognito Chat"
            onClick={() => onNewChat({ projectId: null, incognito: true })}
            className="inline-flex size-7 items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <EyeOffIcon className="size-3.5" />
          </button>
          <button
            type="button"
            title="New Chat"
            onClick={() => onNewChat({ projectId: null, incognito: false })}
            className="inline-flex size-7 items-center justify-center rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] hover:opacity-90 cursor-pointer"
          >
            <PlusIcon className="size-3.5 stroke-[2.2]" />
          </button>
        </div>
      </div>

      {/* Scrollable Projects + Chats */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* PROJECTS SECTION */}
        <div className="space-y-1">
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
              Projects
            </span>
            <button
              type="button"
              onClick={() => setCreatingProject((v) => !v)}
              className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              title="New Project"
            >
              <FolderPlusIcon className="size-3.5" />
            </button>
          </div>

          {creatingProject && (
            <form
              onSubmit={handleCreateProject}
              className="flex items-center gap-1 px-1.5 py-1"
            >
              <input
                autoFocus
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="Project name..."
                className="flex-1 min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--fg-primary)] focus:outline-none"
              />
              <button
                type="submit"
                className="p-1 text-[var(--fg-primary)] cursor-pointer"
              >
                <CheckIcon className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCreatingProject(false)}
                className="p-1 text-[var(--fg-muted)] cursor-pointer"
              >
                <XIcon className="size-3.5" />
              </button>
            </form>
          )}

          {projects.length === 0 && !creatingProject ? (
            <div className="px-2.5 py-1.5 font-tech text-[10px] text-[var(--fg-muted)]">
              No projects yet
            </div>
          ) : (
            projects.map((p) => {
              const isOpen = expandedProjects[p.id] ?? true;
              const childSessions = sessions.filter((s) => s.projectId === p.id);
              const isRenaming = editingId === `p:${p.id}`;

              return (
                <div key={p.id} className="space-y-0.5">
                  {isRenaming ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (editingText.trim()) {
                          await onRenameProject(p.id, editingText.trim());
                        }
                        setEditingId(null);
                      }}
                      className="flex items-center gap-1 px-2 py-1"
                    >
                      <input
                        autoFocus
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        className="flex-1 min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs text-[var(--fg-primary)] focus:outline-none"
                      />
                      <button type="submit" className="p-0.5 cursor-pointer">
                        <CheckIcon className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-0.5 text-[var(--fg-muted)] cursor-pointer"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </form>
                  ) : (
                    <div
                      onClick={() => toggleProject(p.id)}
                      className="group flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 text-xs text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {isOpen ? (
                          <ChevronDownIcon className="size-3 text-[var(--fg-muted)] shrink-0" />
                        ) : (
                          <ChevronRightIcon className="size-3 text-[var(--fg-muted)] shrink-0" />
                        )}
                        <FolderIcon className="size-3.5 text-[var(--fg-secondary)] shrink-0" />
                        <span className="truncate font-medium">{p.name}</span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <span className="font-tech text-[10px] text-[var(--fg-muted)] group-hover:hidden">
                          {childSessions.length}
                        </span>
                        <div className="hidden group-hover:flex items-center gap-0.5">
                          <button
                            type="button"
                            title="New chat in project"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNewChat({ projectId: p.id });
                            }}
                            className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            <PlusIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            title="Rename project"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(`p:${p.id}`);
                              setEditingText(p.name);
                            }}
                            className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            <PencilIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete project"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteProject(p.id);
                            }}
                            className="p-1 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2Icon className="size-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {isOpen && (
                    <div className="space-y-0.5">
                      {childSessions.length === 0 ? (
                        <div className="pl-7 py-1 font-tech text-[10px] text-[var(--fg-muted)]">
                          Empty project
                        </div>
                      ) : (
                        childSessions.map((s) => renderSessionRow(s, true))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* STANDALONE CHATS SECTION */}
        <div className="space-y-1">
          <div className="px-2 pb-1 font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
            Chats
          </div>
          {standaloneSessions.length === 0 ? (
            <div className="px-2.5 py-1.5 font-tech text-[10px] text-[var(--fg-muted)]">
              Start a conversation
            </div>
          ) : (
            standaloneSessions.map((s) => renderSessionRow(s, false))
          )}
        </div>
      </div>

      {/* Bottom Workspace Rail */}
      <div className="p-2.5 border-t border-[var(--border-hairline)] space-y-1 font-tech text-[11px]">
        <button
          type="button"
          onClick={onOpenVault}
          className="w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <LayersIcon className="size-3.5" />
            <span>Context Vault</span>
          </span>
          <span className="text-[10px] text-[var(--fg-muted)]">
            {String(vaultCount).padStart(2, "0")}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenPlaybooks}
          className="w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-[var(--fg-secondary)] hover:bg-[var(--bg-pill)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <WorkflowIcon className="size-3.5" />
            <span>Playbooks</span>
          </span>
          <span className="text-[10px] text-[var(--fg-muted)]">
            {String(playbookCount).padStart(2, "0")}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-[var(--fg-primary)] bg-[var(--bg-pill)]/70 hover:bg-[var(--bg-pill)] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <SettingsIcon className="size-3.5" />
            <span>Settings & Providers</span>
          </span>
        </button>
      </div>
      </div>
    </aside>
  );
}