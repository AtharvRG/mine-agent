"use client";

import React, { useMemo, useState } from "react";
import {
  ChevronDownIcon,
  LayoutListIcon,
  Link2Icon,
  PencilIcon,
  PlusIcon,
  Rows3Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { MessageResponse } from "@/components/ai-elements/message";
import { daemonApi, type StoredMessageRow } from "@/lib/daemon-client";

interface MemoryTurnPair {
  pairId: string;
  userRow?: StoredMessageRow;
  assistantRow?: StoredMessageRow;
  createdAt: string;
}

function toLocalDatetime(iso: string): string {
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return "";
  }
}

export function MemoryModal({
  open,
  onOpenChange,
  rows,
  onRowsChanged,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  rows: StoredMessageRow[];
  onRowsChanged: (rows: StoredMessageRow[]) => void;
}) {
  const [viewMode, setViewMode] = useState<"pairs" | "cards">("pairs");
  const [hoveredPairId, setHoveredPairId] = useState<string | null>(null);
  const [expandedPairs, setExpandedPairs] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [newRole, setNewRole] = useState<"user" | "assistant">("user");
  const [newContent, setNewContent] = useState("");
  const [newDate, setNewDate] = useState(() =>
    toLocalDatetime(new Date().toISOString())
  );

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editRole, setEditRole] = useState<"user" | "assistant">("user");
  const [editContent, setEditContent] = useState("");
  const [editDate, setEditDate] = useState("");

  const pairs = useMemo<MemoryTurnPair[]>(() => {
    const out: MemoryTurnPair[] = [];
    let i = 0;
    while (i < rows.length) {
      const cur = rows[i];
      const next = rows[i + 1];
      if (
        cur.role === "user" &&
        next &&
        next.role === "assistant" &&
        next.session_id === cur.session_id
      ) {
        out.push({
          pairId: `pair-${cur.id}-${next.id}`,
          userRow: cur,
          assistantRow: next,
          createdAt: cur.created_at,
        });
        i += 2;
      } else {
        out.push({
          pairId: `single-${cur.id}`,
          userRow: cur.role === "user" ? cur : undefined,
          assistantRow: cur.role === "assistant" ? cur : undefined,
          createdAt: cur.created_at,
        });
        i += 1;
      }
    }
    return out;
  }, [rows]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setBusy(true);
    const res = await daemonApi.createMemory({
      role: newRole,
      content: newContent,
      createdAt: newDate ? new Date(newDate).toISOString() : undefined,
    });
    onRowsChanged(res.messages);
    setNewContent("");
    setShowAdd(false);
    setBusy(false);
  };

  const handleSaveEdit = async (id: number) => {
    if (!editContent.trim()) return;
    setBusy(true);
    const res = await daemonApi.updateMemory({
      id,
      role: editRole,
      content: editContent,
      createdAt: editDate ? new Date(editDate).toISOString() : undefined,
    });
    onRowsChanged(res.messages);
    setEditingId(null);
    setBusy(false);
  };

  const handleDelete = async (id: number) => {
    setBusy(true);
    const res = await daemonApi.deleteMemory(id);
    onRowsChanged(res.messages);
    setBusy(false);
  };

  const handleWipe = async () => {
    setBusy(true);
    const res = await daemonApi.clearMemory();
    onRowsChanged(res.messages);
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh]">
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-editorial text-xl text-[var(--fg-primary)]">
              Episodic Memory Ledger ({pairs.length} exchanges · {rows.length} rows)
            </h2>
            <p className="font-tech text-[11px] text-[var(--fg-secondary)] mt-0.5">
              Granite-R2 ONNX + SQLite FTS5 · Strictly scoped by Project / Standalone
            </p>
          </div>

          <div className="flex items-center gap-2 font-tech text-[11px]">
            <div className="inline-flex items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("pairs")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] cursor-pointer ${
                  viewMode === "pairs"
                    ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                    : "text-[var(--fg-secondary)]"
                }`}
              >
                <Rows3Icon className="size-3" />
                <span>PAIRS</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] cursor-pointer ${
                  viewMode === "cards"
                    ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                    : "text-[var(--fg-secondary)]"
                }`}
              >
                <LayoutListIcon className="size-3" />
                <span>CARDS</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAdd(!showAdd)}
              className="px-3 py-1.5 rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium flex items-center gap-1 cursor-pointer"
            >
              <PlusIcon className="size-3.5" />
              ADD
            </button>
            <button
              type="button"
              onClick={handleWipe}
              disabled={busy}
              className="px-3 py-1.5 rounded-full border border-[var(--border-hairline)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              WIPE INDEX
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="p-1.5 text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </div>

        {showAdd && (
          <form
            onSubmit={handleAdd}
            className="p-4 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-3"
          >
            <div className="flex gap-3">
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as "user" | "assistant")}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-tech text-xs text-[var(--fg-primary)]"
              >
                <option value="user">user</option>
                <option value="assistant">assistant</option>
              </select>
              <input
                type="datetime-local"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-tech text-xs text-[var(--fg-primary)]"
              />
            </div>
            <textarea
              rows={3}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Durable note or fact to index..."
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 text-xs text-[var(--fg-primary)] focus:outline-none"
            />
            <div className="flex justify-end gap-2 font-tech text-xs">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3 py-1 text-[var(--fg-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1 rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {pairs.length === 0 ? (
            <div className="py-12 text-center font-tech text-xs text-[var(--fg-muted)]">
              No indexed episodic memories yet. Substantive turns are indexed automatically.
            </div>
          ) : (
            pairs.map((pair, idx) => {
              const hovered = hoveredPairId === pair.pairId;
              const expanded = expandedPairs[pair.pairId] ?? false;
              const dateLabel = new Date(pair.createdAt).toISOString().split("T")[0];

              if (viewMode === "pairs") {
                return (
                  <div
                    key={pair.pairId}
                    onMouseEnter={() => setHoveredPairId(pair.pairId)}
                    onMouseLeave={() => setHoveredPairId(null)}
                    className={`rounded-xl border transition-colors overflow-hidden bg-[var(--bg-canvas)] ${
                      hovered
                        ? "border-[var(--fg-primary)]"
                        : "border-[var(--border-hairline)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPairs((p) => ({
                          ...p,
                          [pair.pairId]: !expanded,
                        }))
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-4 text-left cursor-pointer hover:bg-[var(--bg-pill)]"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="font-tech text-[11px] text-[var(--fg-muted)] shrink-0">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="font-tech text-[10px] px-2 py-0.5 rounded-full border border-[var(--border-hairline)] text-[var(--fg-secondary)] shrink-0">
                          {dateLabel}
                        </span>
                        <span className="text-xs font-medium text-[var(--fg-primary)] truncate">
                          {pair.userRow?.content || pair.assistantRow?.content}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-tech text-[10px] text-[var(--fg-muted)]">
                        {pair.userRow && pair.assistantRow && (
                          <span className="inline-flex items-center gap-1">
                            <Link2Icon className="size-3" />
                            #{pair.userRow.id} → #{pair.assistantRow.id}
                          </span>
                        )}
                        <ChevronDownIcon
                          className={`size-3.5 transition-transform ${
                            expanded ? "rotate-180" : ""
                          }`}
                        />
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-[var(--border-hairline)] p-4 space-y-4">
                        {[pair.userRow, pair.assistantRow]
                          .filter((r): r is StoredMessageRow => Boolean(r))
                          .map((row) => (
                            <div
                              key={row.id}
                              className="space-y-1.5 border-l-2 border-[var(--border-strong)] pl-3.5"
                            >
                              <div className="flex items-center justify-between font-tech text-[10px] text-[var(--fg-secondary)]">
                                <span className="uppercase font-semibold text-[var(--fg-primary)]">
                                  #{row.id} · {row.role}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setViewMode("cards");
                                      setEditingId(row.id);
                                      setEditRole(row.role);
                                      setEditContent(row.content);
                                      setEditDate(toLocalDatetime(row.created_at));
                                    }}
                                    className="p-1 hover:text-[var(--fg-primary)] cursor-pointer"
                                  >
                                    <PencilIcon className="size-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(row.id)}
                                    className="p-1 hover:text-red-400 cursor-pointer"
                                  >
                                    <Trash2Icon className="size-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="text-xs">
                                <MessageResponse>{row.content}</MessageResponse>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={pair.pairId}
                  onMouseEnter={() => setHoveredPairId(pair.pairId)}
                  onMouseLeave={() => setHoveredPairId(null)}
                  className="relative pl-4 space-y-2"
                >
                  <div
                    className={`absolute left-1 top-3 bottom-3 w-[2px] rounded-full ${
                      hovered
                        ? "bg-[var(--fg-primary)]"
                        : "bg-[var(--border-hairline)]"
                    }`}
                  />
                  {[pair.userRow, pair.assistantRow]
                    .filter((r): r is StoredMessageRow => Boolean(r))
                    .map((row) => (
                      <div
                        key={row.id}
                        className={`rounded-xl border bg-[var(--bg-canvas)] p-3.5 space-y-2 ${
                          hovered
                            ? "border-[var(--fg-primary)]"
                            : "border-[var(--border-hairline)]"
                        }`}
                      >
                        {editingId === row.id ? (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <select
                                value={editRole}
                                onChange={(e) =>
                                  setEditRole(e.target.value as "user" | "assistant")
                                }
                                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 font-tech text-xs text-[var(--fg-primary)]"
                              >
                                <option value="user">user</option>
                                <option value="assistant">assistant</option>
                              </select>
                              <input
                                type="datetime-local"
                                value={editDate}
                                onChange={(e) => setEditDate(e.target.value)}
                                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 font-tech text-xs text-[var(--fg-primary)]"
                              />
                            </div>
                            <textarea
                              rows={3}
                              value={editContent}
                              onChange={(e) => setEditContent(e.target.value)}
                              className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 text-xs text-[var(--fg-primary)]"
                            />
                            <div className="flex justify-end gap-2 font-tech text-xs">
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="text-[var(--fg-secondary)] cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(row.id)}
                                className="px-2.5 py-1 rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center justify-between font-tech text-[11px] text-[var(--fg-secondary)]">
                              <span>
                                #{row.id} ·{" "}
                                <strong className="uppercase text-[var(--fg-primary)]">
                                  {row.role}
                                </strong>{" "}
                                · {row.created_at.split("T")[0]}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(row.id);
                                    setEditRole(row.role);
                                    setEditContent(row.content);
                                    setEditDate(toLocalDatetime(row.created_at));
                                  }}
                                  className="p-1 hover:text-[var(--fg-primary)] cursor-pointer"
                                >
                                  <PencilIcon className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(row.id)}
                                  className="p-1 hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2Icon className="size-3.5" />
                                </button>
                              </div>
                            </div>
                            <div className="text-xs">
                              <MessageResponse>{row.content}</MessageResponse>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}