"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  FileJsonIcon,
  Loader2Icon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  daemonApi,
  type OnErrorPolicy,
  type PlaybookBlock,
  type PlaybookBlockType,
  type PlaybookInputField,
  type PlaybookItem,
} from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

const CONTAINER_TYPES = new Set<PlaybookBlockType>([
  "for_each",
  "while",
  "if",
  "elif",
  "else",
  "try",
]);

const PALETTE: { type: PlaybookBlockType; label: string; group: string }[] = [
  { type: "action", label: "DO Step", group: "Steps" },
  { type: "for_each", label: "FOR EACH", group: "Loops" },
  { type: "while", label: "WHILE ... MAX", group: "Loops" },
  { type: "if", label: "IF", group: "Branch" },
  { type: "elif", label: "ELIF", group: "Branch" },
  { type: "else", label: "ELSE", group: "Branch" },
  { type: "try", label: "TRY / RETRY", group: "Control" },
  { type: "pace", label: "PACE (s)", group: "Control" },
  { type: "continue", label: "CONTINUE", group: "Control" },
  { type: "break", label: "BREAK", group: "Control" },
  { type: "append_table", label: "APPEND TABLE", group: "Data" },
  { type: "confirm", label: "CONFIRM Gate", group: "Human" },
  { type: "handoff", label: "HANDOFF Gate", group: "Human" },
  { type: "emit", label: "EMIT Tables/CSV", group: "Data" },
];

const SAMPLE_SCOUT_TEMPLATE: {
  title: string;
  slug: string;
  inputsSchema: PlaybookInputField[];
  blocks: PlaybookBlock[];
} = {
  title: "Internship Scout Loop",
  slug: "intern_scout_loop",
  inputsSchema: [
    { key: "since_date", label: "Posted Since", defaultValue: "2026-11-20" },
    { key: "target_city", label: "City", defaultValue: "Bengaluru" },
  ],
  blocks: [
    {
      id: "tpl_1",
      type: "action",
      instruction:
        "Search the web for 5 recent AI/ML or full-stack software engineering internships in India posted since {{since_date}} with stipend and apply link.",
      saveAs: "listings",
    },
    {
      id: "tpl_2",
      type: "for_each",
      itemVar: "job",
      sourceVar: "listings",
      dedupeBy: "url",
      onError: "skip",
      children: [
        {
          id: "tpl_3",
          type: "if",
          condition:
            "job stipend is at least 35000 INR/month and location is {{target_city}} or remote",
          children: [
            {
              id: "tpl_4",
              type: "append_table",
              tableName: "Table_A",
              columnsCsv: "company, role, stipend, location, apply_link",
              dedupeBy: "apply_link",
            },
          ],
        },
        {
          id: "tpl_5",
          type: "else",
          children: [
            {
              id: "tpl_6",
              type: "append_table",
              tableName: "Table_B",
              columnsCsv: "company, role, stipend, location, apply_link",
              dedupeBy: "apply_link",
            },
          ],
        },
      ],
    },
    {
      id: "tpl_7",
      type: "confirm",
      instruction: "Review Table_A shortlist before emitting final Markdown & CSV.",
      tableName: "Table_A",
    },
    {
      id: "tpl_8",
      type: "emit",
      emitTablesCsv: "Table_A, Table_B",
      exportCsv: true,
    },
  ],
};

function newBlock(type: PlaybookBlockType): PlaybookBlock {
  const id = `blk_${Math.random().toString(36).slice(2, 9)}`;
  switch (type) {
    case "action":
      return { id, type, instruction: "", saveAs: "" };
    case "for_each":
      return {
        id,
        type,
        itemVar: "item",
        sourceVar: "items",
        onError: "skip",
        retryCount: 1,
        dedupeBy: "",
        children: [],
      };
    case "while":
      return { id, type, condition: "has_next_page", maxIterations: 10, children: [] };
    case "if":
    case "elif":
      return { id, type, condition: "", children: [] };
    case "else":
      return { id, type, children: [] };
    case "try":
      return { id, type, retryCount: 1, onError: "skip", children: [] };
    case "pace":
      return { id, type, seconds: 4 };
    case "append_table":
      return {
        id,
        type,
        tableName: "Table_A",
        columnsCsv: "company, role, stipend, link",
        dedupeBy: "link",
      };
    case "confirm":
      return {
        id,
        type,
        instruction: "Review extracted rows and approve to continue?",
        tableName: "Table_A",
      };
    case "handoff":
      return {
        id,
        type,
        instruction: "Verify filled form in BrowserOS neo and hit Submit manually",
      };
    case "emit":
      return { id, type, emitTablesCsv: "Table_A, Table_B", exportCsv: true };
    default:
      return { id, type };
  }
}

function mirrorPseudo(
  slug: string,
  inputs: PlaybookInputField[],
  blocks: PlaybookBlock[]
): string {
  const lines = [`PLAYBOOK: ${slug || "untitled_loop"}`];
  if (inputs.length > 0) {
    lines.push(
      `INPUTS: ${inputs.map((i) => `${i.key} = "${i.defaultValue}"`).join(", ")}`
    );
  }
  lines.push("");

  const walk = (list: PlaybookBlock[], depth: number) => {
    const pad = "  ".repeat(depth);
    for (const b of list) {
      if (b.type === "action") {
        lines.push(
          `${pad}DO: ${b.instruction || "___"}${b.saveAs ? ` -> save as ${b.saveAs}` : ""}`
        );
      } else if (b.type === "for_each") {
        lines.push(
          `${pad}FOR EACH ${b.itemVar || "item"} IN ${b.sourceVar || "items"} (on_error: ${b.onError || "skip"}${b.dedupeBy ? `, dedupe: ${b.dedupeBy}` : ""})`
        );
        walk(b.children || [], depth + 1);
      } else if (b.type === "while") {
        lines.push(`${pad}WHILE ${b.condition || "___"} MAX ${b.maxIterations || 10}`);
        walk(b.children || [], depth + 1);
      } else if (b.type === "if" || b.type === "elif") {
        lines.push(`${pad}${b.type.toUpperCase()} ${b.condition || "___"}`);
        walk(b.children || [], depth + 1);
      } else if (b.type === "else") {
        lines.push(`${pad}ELSE`);
        walk(b.children || [], depth + 1);
      } else if (b.type === "try") {
        lines.push(`${pad}TRY (retry: ${b.retryCount ?? 1}, on_error: ${b.onError || "skip"})`);
        walk(b.children || [], depth + 1);
      } else if (b.type === "pace") {
        lines.push(`${pad}PACE ${b.seconds ?? 3}s`);
      } else if (b.type === "append_table") {
        lines.push(
          `${pad}APPEND TO ${b.tableName || "Table_A"} (${b.columnsCsv || "___"})${b.dedupeBy ? ` [dedupe: ${b.dedupeBy}]` : ""}`
        );
      } else if (b.type === "confirm") {
        lines.push(`${pad}CONFIRM "${b.instruction || "___"}"`);
      } else if (b.type === "handoff") {
        lines.push(`${pad}HANDOFF "${b.instruction || "___"}"`);
      } else if (b.type === "emit") {
        lines.push(`${pad}EMIT ${b.emitTablesCsv || "all"}${b.exportCsv ? " + CSV" : ""}`);
      } else {
        lines.push(`${pad}${b.type.toUpperCase()}`);
      }
    }
  };
  walk(blocks, 0);
  return lines.join("\n");
}

function BlockRow({
  block,
  index,
  total,
  depth,
  onUpdate,
  onDelete,
  onMove,
}: {
  block: PlaybookBlock;
  index: number;
  total: number;
  depth: number;
  onUpdate: (next: PlaybookBlock) => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const isContainer = CONTAINER_TYPES.has(block.type);
  const [childTypeToAdd, setChildTypeToAdd] =
    useState<PlaybookBlockType>("action");

  const updateChild = (cIdx: number, nextChild: PlaybookBlock) => {
    const nextKids = [...(block.children || [])];
    nextKids[cIdx] = nextChild;
    onUpdate({ ...block, children: nextKids });
  };

  const deleteChild = (cIdx: number) => {
    const nextKids = (block.children || []).filter((_, i) => i !== cIdx);
    onUpdate({ ...block, children: nextKids });
  };

  const moveChild = (cIdx: number, dir: -1 | 1) => {
    const kids = [...(block.children || [])];
    const target = cIdx + dir;
    if (target < 0 || target >= kids.length) return;
    [kids[cIdx], kids[target]] = [kids[target], kids[cIdx]];
    onUpdate({ ...block, children: kids });
  };

  const inputClass =
    "rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none";

  const accentBorder =
    block.type === "confirm" || block.type === "handoff"
      ? "border-l-amber-400"
      : block.type === "if" || block.type === "elif" || block.type === "else"
        ? "border-l-[var(--fg-primary)]"
        : "border-l-[var(--border-strong)]";

  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border-hairline)] border-l-[3px] bg-[var(--bg-canvas)] p-2.5 space-y-2",
        accentBorder
      )}
    >
      {/* Header row with block badge + inline fields + reorder/delete */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-[var(--bg-pill)] border border-[var(--border-hairline)] px-2 py-0.5 font-tech text-[10px] uppercase font-semibold text-[var(--fg-primary)] shrink-0">
          {block.type.replace("_", " ")}
        </span>

        {block.type === "action" && (
          <>
            <input
              value={block.instruction || ""}
              onChange={(e) => onUpdate({ ...block, instruction: e.target.value })}
              placeholder="What should the agent do? (supports {{input}} / {{var}})"
              className={cn(inputClass, "flex-1 min-w-[200px]")}
            />
            <input
              value={block.saveAs || ""}
              onChange={(e) => onUpdate({ ...block, saveAs: e.target.value })}
              placeholder="save as var"
              className={cn(inputClass, "w-28 font-tech")}
            />
          </>
        )}

        {block.type === "for_each" && (
          <>
            <input
              value={block.itemVar || ""}
              onChange={(e) => onUpdate({ ...block, itemVar: e.target.value })}
              placeholder="item"
              className={cn(inputClass, "w-24 font-tech")}
            />
            <span className="font-tech text-[10px] text-[var(--fg-muted)]">IN</span>
            <input
              value={block.sourceVar || ""}
              onChange={(e) => onUpdate({ ...block, sourceVar: e.target.value })}
              placeholder="listings"
              className={cn(inputClass, "w-28 font-tech")}
            />
            <input
              value={block.dedupeBy || ""}
              onChange={(e) => onUpdate({ ...block, dedupeBy: e.target.value })}
              placeholder="dedupe field"
              className={cn(inputClass, "w-28 font-tech")}
            />
            <select
              value={block.onError || "skip"}
              onChange={(e) =>
                onUpdate({ ...block, onError: e.target.value as OnErrorPolicy })
              }
              className={cn(inputClass, "font-tech")}
            >
              <option value="skip">on_error: skip</option>
              <option value="retry">on_error: retry</option>
              <option value="pause">on_error: pause</option>
              <option value="stop">on_error: stop</option>
            </select>
            {block.onError === "retry" && (
              <>
                <span className="font-tech text-[10px] text-[var(--fg-muted)]">
                  RETRIES
                </span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={block.retryCount ?? 1}
                  onChange={(e) =>
                    onUpdate({
                      ...block,
                      retryCount: Math.max(0, Math.min(5, Number(e.target.value))),
                    })
                  }
                  className={cn(inputClass, "w-14 font-tech")}
                />
              </>
            )}
          </>
        )}

        {block.type === "while" && (
          <>
            <input
              value={block.condition || ""}
              onChange={(e) => onUpdate({ ...block, condition: e.target.value })}
              placeholder="condition (e.g. has next page)"
              className={cn(inputClass, "flex-1 min-w-[180px]")}
            />
            <span className="font-tech text-[10px] text-[var(--fg-muted)]">MAX</span>
            <input
              type="number"
              min={1}
              max={50}
              value={block.maxIterations ?? 10}
              onChange={(e) =>
                onUpdate({ ...block, maxIterations: Number(e.target.value) })
              }
              className={cn(inputClass, "w-16 font-tech")}
            />
          </>
        )}

        {(block.type === "if" || block.type === "elif") && (
          <input
            value={block.condition || ""}
            onChange={(e) => onUpdate({ ...block, condition: e.target.value })}
            placeholder="condition in plain English (e.g. stipend >= 35000 and Bengaluru/remote)"
            className={cn(inputClass, "flex-1 min-w-[220px]")}
          />
        )}

        {block.type === "try" && (
          <>
            <span className="font-tech text-[10px] text-[var(--fg-muted)]">RETRY</span>
            <input
              type="number"
              min={0}
              max={5}
              value={block.retryCount ?? 1}
              onChange={(e) =>
                onUpdate({ ...block, retryCount: Number(e.target.value) })
              }
              className={cn(inputClass, "w-14 font-tech")}
            />
            <select
              value={block.onError || "skip"}
              onChange={(e) =>
                onUpdate({ ...block, onError: e.target.value as OnErrorPolicy })
              }
              className={cn(inputClass, "font-tech")}
            >
              <option value="skip">on_error: skip</option>
              <option value="pause">on_error: pause</option>
              <option value="stop">on_error: stop</option>
            </select>
          </>
        )}

        {block.type === "pace" && (
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={1}
              max={60}
              value={block.seconds ?? 4}
              onChange={(e) =>
                onUpdate({ ...block, seconds: Number(e.target.value) })
              }
              className={cn(inputClass, "w-16 font-tech")}
            />
            <span className="font-tech text-[10px] text-[var(--fg-muted)]">
              seconds between actions
            </span>
          </div>
        )}

        {block.type === "append_table" && (
          <>
            <input
              value={block.tableName || ""}
              onChange={(e) => onUpdate({ ...block, tableName: e.target.value })}
              placeholder="Table_A"
              className={cn(inputClass, "w-28 font-tech")}
            />
            <input
              value={block.columnsCsv || ""}
              onChange={(e) => onUpdate({ ...block, columnsCsv: e.target.value })}
              placeholder="columns CSV (company, stipend, contact, link)"
              className={cn(inputClass, "flex-1 min-w-[180px]")}
            />
            <input
              value={block.dedupeBy || ""}
              onChange={(e) => onUpdate({ ...block, dedupeBy: e.target.value })}
              placeholder="dedupe col"
              className={cn(inputClass, "w-24 font-tech")}
            />
          </>
        )}

        {(block.type === "confirm" || block.type === "handoff") && (
          <>
            <input
              value={block.instruction || ""}
              onChange={(e) => onUpdate({ ...block, instruction: e.target.value })}
              placeholder="Message shown on pause card..."
              className={cn(inputClass, "flex-1 min-w-[200px]")}
            />
            {block.type === "confirm" && (
              <input
                value={block.tableName || ""}
                onChange={(e) => onUpdate({ ...block, tableName: e.target.value })}
                placeholder="review table"
                className={cn(inputClass, "w-28 font-tech")}
              />
            )}
          </>
        )}

        {block.type === "emit" && (
          <>
            <input
              value={block.emitTablesCsv || ""}
              onChange={(e) =>
                onUpdate({ ...block, emitTablesCsv: e.target.value })
              }
              placeholder="Table_A, Table_B, Table_C"
              className={cn(inputClass, "flex-1 min-w-[160px] font-tech")}
            />
            <label className="inline-flex items-center gap-1.5 font-tech text-[10px] text-[var(--fg-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(block.exportCsv)}
                onChange={(e) =>
                  onUpdate({ ...block, exportCsv: e.target.checked })
                }
              />
              <span>Export CSV</span>
            </label>
          </>
        )}

        <div className="ml-auto flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronUpIcon className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronDownIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="p-1 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
          >
            <Trash2Icon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Nested container children */}
      {isContainer && (
        <div className="ml-3 pl-3 border-l border-[var(--border-hairline)] space-y-2 pt-1">
          {(block.children || []).map((child, cIdx) => (
            <BlockRow
              key={child.id}
              block={child}
              index={cIdx}
              total={(block.children || []).length}
              depth={depth + 1}
              onUpdate={(n) => updateChild(cIdx, n)}
              onDelete={() => deleteChild(cIdx)}
              onMove={(dir) => moveChild(cIdx, dir)}
            />
          ))}

          {depth < 4 && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <select
                value={childTypeToAdd}
                onChange={(e) =>
                  setChildTypeToAdd(e.target.value as PlaybookBlockType)
                }
                className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-0.5 font-tech text-[10px] text-[var(--fg-secondary)]"
              >
                {PALETTE.map((p) => (
                  <option key={p.type} value={p.type}>
                    + {p.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  onUpdate({
                    ...block,
                    children: [
                      ...(block.children || []),
                      newBlock(childTypeToAdd),
                    ],
                  })
                }
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-0.5 font-tech text-[10px] text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] cursor-pointer"
              >
                <PlusIcon className="size-2.5" />
                <span>Nest Block</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PlaybookModalProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  playbooks: PlaybookItem[];
  initialEditId?: string | null;
  activeModelId: string;
  activeProfileId?: string;
  onPlaybooksChanged: (list: PlaybookItem[]) => void;
  onRequestRunInChat: (pb: PlaybookItem) => void;
}

export function PlaybookModal(props: PlaybookModalProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <PlaybookModalBody {...props} /> : null}
    </Dialog>
  );
}

function PlaybookModalBody({
  onOpenChange,
  playbooks,
  initialEditId,
  activeModelId,
  activeProfileId,
  onPlaybooksChanged,
  onRequestRunInChat,
}: PlaybookModalProps) {
  const initialPb =
    (initialEditId ? playbooks.find((p) => p.id === initialEditId) : null) ||
    playbooks[0] ||
    null;

  const [selectedId, setSelectedId] = useState<string | "new">(
    initialPb ? initialPb.id : "new"
  );
  const [title, setTitle] = useState(initialPb?.title ?? "Internship Scout Loop");
  const [slug, setSlug] = useState(initialPb?.slug ?? "intern_scout_loop");
  const [description, setDescription] = useState(initialPb?.description ?? "");
  const [inputsSchema, setInputsSchema] = useState<PlaybookInputField[]>(
    initialPb?.inputsSchema ?? [
      { key: "since_date", label: "Posted Since", defaultValue: "2026-11-20" },
    ]
  );
  const [blocks, setBlocks] = useState<PlaybookBlock[]>(
    initialPb?.blocks ?? [newBlock("action"), newBlock("confirm"), newBlock("emit")]
  );

  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<{
    walkthrough: string;
    concerns: string[];
    suggestedBlocks: PlaybookBlock[] | null;
    suggestedPseudoCode: string | null;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [importJsonText, setImportJsonText] = useState("");
  const [importMode, setImportMode] = useState<"rename" | "overwrite">("rename");
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);

  const handleExportCurrent = () => {
    const bundle = {
      format: "mine-playbook",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      playbooks: [
        {
          slug: slug || "untitled_loop",
          title: title || "Untitled Playbook",
          description,
          inputsSchema,
          blocks,
        },
      ],
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug || "playbook"}.mine-playbook.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(`Exported ${slug || "playbook"}.mine-playbook.json`);
  };

  const handleImportPayload = async (rawText: string) => {
    setImporting(true);
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(rawText);
      const res = await daemonApi.importPlaybooks(parsed, importMode);
      onPlaybooksChanged(res.playbooks);
      if (res.imported[0]) loadPlaybook(res.imported[0]);
      setImportJsonText("");
      setShowImportDrawer(false);
      setStatusMsg(
        `Imported ${res.imported.length} playbook(s)${res.skipped ? ` (${res.skipped} skipped)` : ""}.`
      );
    } catch (err: unknown) {
      setStatusMsg(
        err instanceof Error ? err.message : "Invalid Playbook JSON file"
      );
    } finally {
      setImporting(false);
    }
  };

  const loadPlaybook = (pb: PlaybookItem | null) => {
    setVerification(null);
    setStatusMsg(null);
    if (!pb) {
      setSelectedId("new");
      setTitle("");
      setSlug("");
      setDescription("");
      setInputsSchema([]);
      setBlocks([newBlock("action")]);
      return;
    }
    setSelectedId(pb.id);
    setTitle(pb.title);
    setSlug(pb.slug);
    setDescription(pb.description);
    setInputsSchema(pb.inputsSchema);
    setBlocks(pb.blocks);
  };

  const pseudoCode = useMemo(
    () => mirrorPseudo(slug, inputsSchema, blocks),
    [slug, inputsSchema, blocks]
  );

  const handleSave = async (): Promise<PlaybookItem | null> => {
    if (!title.trim() && !slug.trim()) {
      setStatusMsg("Provide a title or slug.");
      return null;
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await daemonApi.savePlaybook({
        id: selectedId === "new" ? undefined : selectedId,
        slug: slug.trim() || title.trim(),
        title: title.trim() || slug.trim(),
        description,
        blocks,
        inputsSchema,
      });
      onPlaybooksChanged(res.playbooks);
      setSelectedId(res.playbook.id);
      setSlug(res.playbook.slug);
      setStatusMsg(`Saved playbook /${res.playbook.slug}`);
      return res.playbook;
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : "Save failed");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setStatusMsg(null);
    try {
      const res = await daemonApi.verifyPlaybook({
        slug: slug || "loop",
        title: title || "Playbook",
        inputsSchema,
        blocks,
        modelId: activeModelId,
        profileId: activeProfileId,
      });
      setVerification(res);
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const moveTop = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setBlocks(copy);
  };

  return (
    <DialogContent className="max-w-6xl max-h-[90vh]">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-2xl text-[var(--fg-primary)]">
            Playbook Builder
          </h2>
          <p className="font-tech text-[11px] text-[var(--fg-secondary)]">
            Scratch-style deterministic loops - Verify with 1 concrete example before running
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={verifying || blocks.length === 0}
            onClick={handleVerify}
          >
            {verifying ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <SparklesIcon className="size-3.5" />
            )}
            <span>Verify with Agent</span>
          </Button>

          <Button size="sm" variant="outline" disabled={saving} onClick={handleSave}>
            {saving ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <CheckIcon className="size-3.5" />
            )}
            <span>Save</span>
          </Button>

          <Button
            size="sm"
            disabled={saving || blocks.length === 0}
            onClick={async () => {
              const saved = await handleSave();
              if (saved) {
                onOpenChange(false);
                onRequestRunInChat(saved);
              }
            }}
          >
            <PlayIcon className="size-3.5" />
            <span>Prepare Run</span>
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

      {/* 3-Column Body: Saved Playbooks | Block Canvas | Text Mirror + Dry-Run Verifier */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)_320px] overflow-hidden">
        {/* Saved Playbooks Rail */}
        <div className="border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] p-3 space-y-2 overflow-y-auto bg-[var(--bg-canvas)]/40">
          <Button
            size="sm"
            variant="outline"
            onClick={() => loadPlaybook(null)}
            className="w-full justify-start"
          >
            <PlusIcon className="size-3.5" />
            <span>New Playbook</span>
          </Button>

          <div className="grid grid-cols-2 gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowImportDrawer((v) => !v)}
              className="w-full"
            >
              <UploadIcon className="size-3" />
              <span>Import</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={handleExportCurrent}
              title="Export current playbook JSON"
              className="w-full"
            >
              <DownloadIcon className="size-3" />
              <span>Export</span>
            </Button>
          </div>

          <div className="flex items-center justify-between gap-1 pt-0.5 font-tech text-[10px]">
            <button
              type="button"
              onClick={() => {
                setSelectedId("new");
                setTitle(SAMPLE_SCOUT_TEMPLATE.title);
                setSlug(SAMPLE_SCOUT_TEMPLATE.slug);
                setInputsSchema(SAMPLE_SCOUT_TEMPLATE.inputsSchema);
                setBlocks(SAMPLE_SCOUT_TEMPLATE.blocks);
                setStatusMsg("Loaded Internship Scout template.");
              }}
              className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] underline-offset-4 hover:underline cursor-pointer"
            >
              Load template
            </button>
            {playbooks.length > 0 && (
              <a
                href={daemonApi.exportPlaybooksUrl()}
                download="mine-playbooks-bundle.json"
                className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] underline-offset-4 hover:underline"
              >
                Export all
              </a>
            )}
          </div>

          <div className="space-y-1 pt-1">
            {playbooks.map((pb) => (
              <div
                key={pb.id}
                onClick={() => loadPlaybook(pb)}
                className={cn(
                  "group rounded-xl border px-2.5 py-2 cursor-pointer transition-colors",
                  selectedId === pb.id
                    ? "border-[var(--border-strong)] bg-[var(--bg-pill)]"
                    : "border-transparent hover:bg-[var(--bg-pill)]/60"
                )}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[var(--fg-primary)] truncate">
                    {pb.title}
                  </span>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      setStatusMsg(null);
                      try {
                        const res = await daemonApi.deletePlaybook(pb.id);
                        onPlaybooksChanged(res.playbooks);
                        if (selectedId === pb.id) {
                          loadPlaybook(res.playbooks[0] || null);
                        }
                      } catch (err: unknown) {
                        setStatusMsg(
                          err instanceof Error
                            ? err.message
                            : "Delete failed"
                        );
                      }
                    }}
                    className="hidden group-hover:block p-0.5 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                </div>
                <div className="font-tech text-[10px] text-[var(--fg-muted)] truncate">
                  /{pb.slug} | {pb.blocks.length} blocks
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Center Scratch-Style Block Canvas */}
        <div className="p-4 overflow-y-auto space-y-4">
          {showImportDrawer && (
            <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5 animate-studio-reveal">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-tech text-[10px] uppercase tracking-widest text-[var(--fg-primary)]">
                  <FileJsonIcon className="size-3.5" />
                  Import Playbook JSON
                </span>
                <div className="flex items-center gap-2 font-tech text-[10px]">
                  <select
                    value={importMode}
                    onChange={(e) =>
                      setImportMode(e.target.value as "rename" | "overwrite")
                    }
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--fg-secondary)]"
                  >
                    <option value="rename">Auto-rename duplicates</option>
                    <option value="overwrite">Overwrite matching slug</option>
                  </select>
                  <input
                    ref={importFileRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const txt = await file.text();
                      await handleImportPayload(txt);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={importing}
                    onClick={() => importFileRef.current?.click()}
                  >
                    <UploadIcon className="size-3" />
                    <span>Pick .json File</span>
                  </Button>
                </div>
              </div>

              <textarea
                rows={4}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder='Paste exported Mine Playbook JSON ({ "format": "mine-playbook", "playbooks": [...] } or single playbook)...'
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 font-tech text-[11px] text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />

              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowImportDrawer(false)}
                >
                  Close
                </Button>
                <Button
                  size="sm"
                  disabled={importing || !importJsonText.trim()}
                  onClick={() => handleImportPayload(importJsonText)}
                >
                  {importing ? (
                    <Loader2Icon className="size-3 animate-spin" />
                  ) : (
                    <CheckIcon className="size-3" />
                  )}
                  <span>Import JSON</span>
                </Button>
              </div>
            </div>
          )}
          {/* Metadata + Runtime Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Playbook title (e.g. Internship Scout)"
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="loop_id / slug (e.g. intern_scout_loop)"
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
          </div>

          {/* Runtime Input Variables */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                Runtime Inputs (Editable on In-Chat Confirmation Card)
              </span>
              <button
                type="button"
                onClick={() =>
                  setInputsSchema((prev) => [
                    ...prev,
                    { key: `param_${prev.length + 1}`, label: "Param", defaultValue: "" },
                  ])
                }
                className="inline-flex items-center gap-1 font-tech text-[10px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <PlusIcon className="size-3" />
                <span>Add Input</span>
              </button>
            </div>

            {inputsSchema.map((inp, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  value={inp.key}
                  onChange={(e) =>
                    setInputsSchema((p) =>
                      p.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x))
                    )
                  }
                  placeholder="key"
                  className="w-28 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1 font-tech text-xs text-[var(--fg-primary)]"
                />
                <input
                  value={inp.defaultValue}
                  onChange={(e) =>
                    setInputsSchema((p) =>
                      p.map((x, i) =>
                        i === idx ? { ...x, defaultValue: e.target.value } : x
                      )
                    )
                  }
                  placeholder="default value"
                  className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--fg-primary)]"
                />
                <button
                  type="button"
                  onClick={() =>
                    setInputsSchema((p) => p.filter((_, i) => i !== idx))
                  }
                  className="p-1 text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
                >
                  <Trash2Icon className="size-3" />
                </button>
              </div>
            ))}
          </div>

          {/* Block Palette Bar */}
          <div className="flex flex-wrap gap-1.5">
            {PALETTE.map((p) => (
              <button
                key={p.type}
                type="button"
                onClick={() => setBlocks((prev) => [...prev, newBlock(p.type)])}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 font-tech text-[10px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] transition-colors cursor-pointer"
              >
                <PlusIcon className="size-2.5" />
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          {/* Blocks Stack */}
          <div className="space-y-2">
            {blocks.map((b, idx) => (
              <BlockRow
                key={b.id}
                block={b}
                index={idx}
                total={blocks.length}
                depth={0}
                onUpdate={(next) =>
                  setBlocks((prev) => prev.map((x, i) => (i === idx ? next : x)))
                }
                onDelete={() =>
                  setBlocks((prev) => prev.filter((_, i) => i !== idx))
                }
                onMove={(dir) => moveTop(idx, dir)}
              />
            ))}
          </div>
        </div>

        {/* Right Panel: Live Text Mirror + Agent Dry-Run Alignment */}
        <div className="border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)] p-4 overflow-y-auto space-y-4 bg-[var(--bg-canvas)]/40">
          {statusMsg && (
            <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-pill)] px-3 py-2 font-tech text-[11px] text-[var(--fg-primary)]">
              {statusMsg}
            </div>
          )}

          <div className="space-y-1.5">
            <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
              Live Pseudo-Code Mirror
            </span>
            <pre className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-tech text-[11px] leading-5 text-[var(--fg-secondary)] overflow-x-auto whitespace-pre-wrap m-0">
              {pseudoCode}
            </pre>
          </div>

          {verification && (
            <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
              <div className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-primary)]">
                1-Example Dry-Run Alignment
              </div>
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs leading-5 text-[var(--fg-secondary)] whitespace-pre-wrap">
                {verification.walkthrough}
              </div>

              {verification.concerns.length > 0 && (
                <div className="space-y-1">
                  <div className="font-tech text-[10px] uppercase tracking-widest text-amber-400">
                    Suggested Hardening
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--fg-secondary)]">
                    {verification.concerns.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {verification.suggestedBlocks && verification.suggestedPseudoCode && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                      Proposed Block Edit
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        setBlocks(verification.suggestedBlocks!);
                        setVerification(null);
                        setStatusMsg("Applied agent's suggested block structure.");
                      }}
                    >
                      Apply Edit
                    </Button>
                  </div>
                  <pre className="rounded-xl border border-amber-500/30 bg-[var(--bg-canvas)] p-3 font-tech text-[10px] leading-5 text-[var(--fg-secondary)] overflow-x-auto whitespace-pre-wrap m-0">
                    {verification.suggestedPseudoCode}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </DialogContent>
  );
}

