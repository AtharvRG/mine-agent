import crypto from "crypto";
import fs from "fs";
import path from "path";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { browserOs, loadBrowserSkillPrompt } from "./browseros";
import { db } from "./db";
import { eventHub } from "./events";
import { saveMessage } from "./memory";
import { providerPool } from "./provider-pool";
import {
  buildArtifactRef,
  ensureSessionWorkspace,
  READ_ARTIFACT_TOOL_SCHEMA,
  readWorkspaceTextArtifact,
  runSandboxExec,
  SANDBOX_EXEC_TOOL_SCHEMA,
} from "./sandbox";
import {
  createWebSearchToolSchema,
  executeParallelWebSearch,
} from "./search-tool";
import {
  buildStrictVaultPromptContext,
  searchCheckedVault,
  VAULT_SEARCH_TOOL_SCHEMA,
} from "./vault";
import type {
  ArtifactRef,
  OnErrorPolicy,
  PausePromptState,
  PlaybookBlock,
  PlaybookBlockType,
  PlaybookDTO,
  PlaybookInputField,
  PlaybookRunCursor,
  PlaybookRunDTO,
  RunStatus,
} from "./types";

const ALLOWED_BLOCK_TYPES = new Set<PlaybookBlockType>([
  "action",
  "for_each",
  "while",
  "if",
  "elif",
  "else",
  "try",
  "pace",
  "append_table",
  "confirm",
  "handoff",
  "continue",
  "break",
  "emit",
]);

const ALLOWED_ERROR_POLICIES = new Set<OnErrorPolicy>([
  "skip",
  "pause",
  "stop",
  "retry",
]);

interface PlaybookRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  blocks_ast_json: string;
  inputs_schema_json: string;
  created_at: string;
  updated_at: string;
}

interface PlaybookRunRow {
  id: string;
  playbook_id: string;
  session_id: string;
  status: RunStatus;
  cursor_json: string;
  inputs_json: string;
  vars_json: string;
  tables_json: string;
  dedupe_keys_json: string;
  pause_prompt_json: string | null;
  error_text: string | null;
  created_at: string;
  updated_at: string;
}

interface ActiveRunControl {
  abort: AbortController;
  resumeResolver?: (payload: {
    approved: boolean;
    selectedRowIndices?: number[];
    note?: string;
  }) => void;
}

const activeRuns = new Map<string, ActiveRunControl>();

/**
 * Strips <think>...</think> blocks, extracts fenced JSON if present,
 * or locates the outermost balanced JSON object/array inside prose.
 */
function extractJsonFromModelOutput(raw: string): unknown | null {
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();

  if (!withoutThink) return null;

  // 1. Direct parse
  try {
    return JSON.parse(withoutThink);
  } catch {
    // continue
  }

  // 2. Fenced ```json ... ``` block
  const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }

  // 3. Balanced outermost { ... } or [ ... ] scan
  const startObj = withoutThink.indexOf("{");
  const startArr = withoutThink.indexOf("[");
  const candidates: number[] = [];
  if (startObj !== -1) candidates.push(startObj);
  if (startArr !== -1) candidates.push(startArr);
  candidates.sort((a, b) => a - b);

  for (const startIdx of candidates) {
    const openCh = withoutThink[startIdx];
    const closeCh = openCh === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = startIdx; i < withoutThink.length; i++) {
      const ch = withoutThink[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) {
          const slice = withoutThink.slice(startIdx, i + 1);
          try {
            return JSON.parse(slice);
          } catch {
            break;
          }
        }
      }
    }
  }

  return null;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || `loop_${Date.now().toString(36)}`
  );
}

/**
 * Recursively sanitizes and validates imported or LLM-suggested blocks.
 */
export function sanitizePlaybookBlocks(raw: unknown): PlaybookBlock[] {
  if (!Array.isArray(raw)) return [];
  const out: PlaybookBlock[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const type = String(obj.type || "") as PlaybookBlockType;
    if (!ALLOWED_BLOCK_TYPES.has(type)) continue;

    const clean: PlaybookBlock = {
      id:
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim()
          : `blk_${crypto.randomBytes(4).toString("hex")}`,
      type,
    };

    if (typeof obj.instruction === "string") clean.instruction = obj.instruction;
    if (typeof obj.condition === "string") clean.condition = obj.condition;
    if (typeof obj.itemVar === "string") clean.itemVar = obj.itemVar;
    if (typeof obj.sourceVar === "string") clean.sourceVar = obj.sourceVar;
    if (typeof obj.maxIterations === "number" && Number.isFinite(obj.maxIterations)) {
      clean.maxIterations = Math.max(1, Math.min(50, Math.floor(obj.maxIterations)));
    }
    if (typeof obj.saveAs === "string") clean.saveAs = obj.saveAs;
    if (typeof obj.tableName === "string") clean.tableName = obj.tableName;
    if (typeof obj.columnsCsv === "string") clean.columnsCsv = obj.columnsCsv;
    if (typeof obj.dedupeBy === "string") clean.dedupeBy = obj.dedupeBy;
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds)) {
      clean.seconds = Math.max(1, Math.min(60, Math.floor(obj.seconds)));
    }
    if (typeof obj.retryCount === "number" && Number.isFinite(obj.retryCount)) {
      clean.retryCount = Math.max(0, Math.min(5, Math.floor(obj.retryCount)));
    }
    if (
      typeof obj.onError === "string" &&
      ALLOWED_ERROR_POLICIES.has(obj.onError as OnErrorPolicy)
    ) {
      clean.onError = obj.onError as OnErrorPolicy;
    }
    if (typeof obj.emitTablesCsv === "string") clean.emitTablesCsv = obj.emitTablesCsv;
    if (typeof obj.exportCsv === "boolean") clean.exportCsv = obj.exportCsv;
    if (Array.isArray(obj.children)) {
      clean.children = sanitizePlaybookBlocks(obj.children);
    }

    out.push(clean);
  }

  return out;
}

function sanitizeInputsSchema(raw: unknown): PlaybookInputField[] {
  if (!Array.isArray(raw)) return [];
  const out: PlaybookInputField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const key = String(obj.key || "").trim();
    if (!key) continue;
    out.push({
      key,
      label: typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : key,
      defaultValue: typeof obj.defaultValue === "string" ? obj.defaultValue : "",
    });
  }
  return out;
}

function collectForEachSourceVars(blocks: PlaybookBlock[]): Set<string> {
  const vars = new Set<string>();
  const walk = (list: PlaybookBlock[]) => {
    for (const b of list) {
      if (b.type === "for_each" && b.sourceVar?.trim()) {
        vars.add(b.sourceVar.trim());
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  return vars;
}

function rowToPlaybookDTO(row: PlaybookRow): PlaybookDTO {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    blocks: JSON.parse(row.blocks_ast_json || "[]") as PlaybookBlock[],
    inputsSchema: JSON.parse(
      row.inputs_schema_json || "[]"
    ) as PlaybookInputField[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRunDTO(row: PlaybookRunRow): PlaybookRunDTO {
  const pb = db
    .prepare(`SELECT slug, title FROM playbooks WHERE id = ?`)
    .get(row.playbook_id) as { slug: string; title: string } | undefined;

  const dedupeKeys = JSON.parse(row.dedupe_keys_json || "[]") as string[];
  return {
    id: row.id,
    playbookId: row.playbook_id,
    playbookSlug: pb?.slug || "deleted",
    playbookTitle: pb?.title || "Playbook",
    sessionId: row.session_id,
    status: row.status,
    cursor: JSON.parse(
      row.cursor_json || '{"completedSteps":0,"logs":[]}'
    ) as PlaybookRunCursor,
    inputs: JSON.parse(row.inputs_json || "{}") as Record<string, string>,
    vars: JSON.parse(row.vars_json || "{}") as Record<string, unknown>,
    tables: JSON.parse(row.tables_json || "{}") as Record<
      string,
      Record<string, unknown>[]
    >,
    dedupeCount: dedupeKeys.length,
    pausePrompt: row.pause_prompt_json
      ? (JSON.parse(row.pause_prompt_json) as PausePromptState)
      : null,
    errorText: row.error_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listPlaybooks(): PlaybookDTO[] {
  const rows = db
    .prepare(`SELECT * FROM playbooks ORDER BY updated_at DESC`)
    .all() as PlaybookRow[];
  return rows.map(rowToPlaybookDTO);
}

export function getPlaybookById(id: string): PlaybookDTO | null {
  const row = db
    .prepare(`SELECT * FROM playbooks WHERE id = ?`)
    .get(id) as PlaybookRow | undefined;
  return row ? rowToPlaybookDTO(row) : null;
}

export function getPlaybookBySlug(slug: string): PlaybookDTO | null {
  const clean = slug.toLowerCase().replace(/^\/+/, "").trim();
  const row = db
    .prepare(`SELECT * FROM playbooks WHERE LOWER(slug) = ?`)
    .get(clean) as PlaybookRow | undefined;
  return row ? rowToPlaybookDTO(row) : null;
}

export function matchPlaybookFromPrompt(prompt: string): PlaybookDTO | null {
  const trimmed = prompt.trim();
  const slashMatch = trimmed.match(/^\/([a-zA-Z0-9_-]+)/);
  if (slashMatch) {
    return getPlaybookBySlug(slashMatch[1]);
  }

  const all = listPlaybooks();
  const lower = trimmed.toLowerCase();
  if (/\b(run|execute|start|trigger|launch|use)\b/.test(lower)) {
    for (const pb of all) {
      const slugRe = new RegExp(
        `\\b${pb.slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
        "i"
      );
      if (slugRe.test(trimmed)) return pb;
    }
  }
  return null;
}

function makeUniqueSlug(base: string, ignoreId?: string): string {
  const clean = sanitizeSlug(base);
  let candidate = clean;
  let suffix = 2;
  while (true) {
    const existing = db
      .prepare(`SELECT id FROM playbooks WHERE LOWER(slug) = ?`)
      .get(candidate.toLowerCase()) as { id: string } | undefined;
    if (!existing || (ignoreId && existing.id === ignoreId)) {
      return candidate;
    }
    candidate = `${clean}_${suffix++}`;
  }
}

export function upsertPlaybook(input: {
  id?: string;
  slug: string;
  title: string;
  description?: string;
  blocks: PlaybookBlock[];
  inputsSchema: PlaybookInputField[];
}): PlaybookDTO {
  const now = new Date().toISOString();
  const existing = input.id
    ? (db
        .prepare(`SELECT * FROM playbooks WHERE id = ?`)
        .get(input.id) as PlaybookRow | undefined)
    : undefined;

  const id = existing ? existing.id : crypto.randomUUID();
  const slug = makeUniqueSlug(input.slug || input.title, id);
  const cleanBlocks = sanitizePlaybookBlocks(input.blocks);
  const cleanInputs = sanitizeInputsSchema(input.inputsSchema);

  if (existing) {
    db.prepare(
      `UPDATE playbooks
       SET slug = ?, title = ?, description = ?, blocks_ast_json = ?, inputs_schema_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      slug,
      input.title.trim() || slug,
      (input.description || "").trim(),
      JSON.stringify(cleanBlocks),
      JSON.stringify(cleanInputs),
      now,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO playbooks (id, slug, title, description, blocks_ast_json, inputs_schema_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      input.title.trim() || slug,
      (input.description || "").trim(),
      JSON.stringify(cleanBlocks),
      JSON.stringify(cleanInputs),
      now,
      now
    );
  }

  const saved = db
    .prepare(`SELECT * FROM playbooks WHERE id = ?`)
    .get(id) as PlaybookRow;
  return rowToPlaybookDTO(saved);
}

/**
 * Exports one playbook or all playbooks as a clean portable Mine JSON bundle.
 */
export function exportPlaybooksBundle(playbookId?: string): {
  format: "mine-playbook";
  schemaVersion: 1;
  exportedAt: string;
  playbooks: {
    slug: string;
    title: string;
    description: string;
    inputsSchema: PlaybookInputField[];
    blocks: PlaybookBlock[];
  }[];
} {
  const list = playbookId
    ? [getPlaybookById(playbookId)].filter((p): p is PlaybookDTO => Boolean(p))
    : listPlaybooks();

  return {
    format: "mine-playbook",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    playbooks: list.map((p) => ({
      slug: p.slug,
      title: p.title,
      description: p.description,
      inputsSchema: p.inputsSchema,
      blocks: p.blocks,
    })),
  };
}

/**
 * Imports Playbooks from:
 * 1) A Mine export bundle `{ format: "mine-playbook", playbooks: [...] }`
 * 2) A single playbook object `{ slug, title, inputsSchema, blocks }`
 * 3) A raw JSON array of playbook objects
 */
export function importPlaybooksFromJson(
  payload: unknown,
  mode: "rename" | "overwrite" = "rename"
): { imported: PlaybookDTO[]; skipped: number } {
  let rawEntries: unknown[] = [];

  if (Array.isArray(payload)) {
    rawEntries = payload;
  } else if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.playbooks)) {
      rawEntries = obj.playbooks;
    } else if (Array.isArray(obj.blocks)) {
      rawEntries = [obj];
    }
  }

  if (rawEntries.length === 0) {
    throw new Error(
      'Invalid Playbook JSON. Expected `{ "blocks": [...] }` or `{ "playbooks": [...] }`.'
    );
  }

  const imported: PlaybookDTO[] = [];
  let skipped = 0;

  for (const entry of rawEntries) {
    if (!entry || typeof entry !== "object") {
      skipped++;
      continue;
    }
    const e = entry as Record<string, unknown>;
    const blocks = sanitizePlaybookBlocks(e.blocks);
    if (blocks.length === 0) {
      skipped++;
      continue;
    }

    const title =
      typeof e.title === "string" && e.title.trim()
        ? e.title.trim()
        : typeof e.slug === "string" && e.slug.trim()
          ? e.slug.trim()
          : "Imported Playbook";
    const slugRaw =
      typeof e.slug === "string" && e.slug.trim() ? e.slug.trim() : title;
    const description =
      typeof e.description === "string" ? e.description : "";
    const inputsSchema = sanitizeInputsSchema(e.inputsSchema);

    let targetId: string | undefined;
    if (mode === "overwrite") {
      const existing = getPlaybookBySlug(sanitizeSlug(slugRaw));
      if (existing) targetId = existing.id;
    }

    const saved = upsertPlaybook({
      id: targetId,
      slug: slugRaw,
      title,
      description,
      blocks,
      inputsSchema,
    });
    imported.push(saved);
  }

  if (imported.length === 0) {
    throw new Error("No valid Playbook blocks found in JSON payload.");
  }

  return { imported, skipped };
}

export function deletePlaybook(id: string): void {
  db.prepare(`DELETE FROM playbooks WHERE id = ?`).run(id);
}

export function listRunsForSession(sessionId: string): PlaybookRunDTO[] {
  const rows = db
    .prepare(
      `SELECT * FROM playbook_runs WHERE session_id = ? ORDER BY created_at DESC LIMIT 20`
    )
    .all(sessionId) as PlaybookRunRow[];
  return rows.map(rowToRunDTO);
}

export function getRunById(runId: string): PlaybookRunDTO | null {
  const row = db
    .prepare(`SELECT * FROM playbook_runs WHERE id = ?`)
    .get(runId) as PlaybookRunRow | undefined;
  return row ? rowToRunDTO(row) : null;
}

export function renderBlocksToPseudoCode(
  slug: string,
  inputs: PlaybookInputField[],
  blocks: PlaybookBlock[]
): string {
  const lines: string[] = [`PLAYBOOK: ${slug || "untitled_loop"}`];
  if (inputs.length > 0) {
    lines.push(
      `INPUTS: ${inputs.map((i) => `${i.key} = "${i.defaultValue}"`).join(", ")}`
    );
  }
  lines.push("");

  const walk = (list: PlaybookBlock[], depth: number) => {
    const pad = "  ".repeat(depth);
    for (const b of list) {
      switch (b.type) {
        case "action":
          lines.push(
            `${pad}DO: ${b.instruction || "(step)"}${b.saveAs ? ` -> save as ${b.saveAs}` : ""}`
          );
          break;
        case "for_each":
          lines.push(
            `${pad}FOR EACH ${b.itemVar || "item"} IN ${b.sourceVar || "items"} (on_error: ${b.onError || "skip"}${b.dedupeBy ? `, dedupe: ${b.dedupeBy}` : ""})`
          );
          walk(b.children || [], depth + 1);
          break;
        case "while":
          lines.push(
            `${pad}WHILE ${b.condition || "has_more"} MAX ${b.maxIterations || 10}`
          );
          walk(b.children || [], depth + 1);
          break;
        case "if":
          lines.push(`${pad}IF ${b.condition || "condition"}`);
          walk(b.children || [], depth + 1);
          break;
        case "elif":
          lines.push(`${pad}ELIF ${b.condition || "condition"}`);
          walk(b.children || [], depth + 1);
          break;
        case "else":
          lines.push(`${pad}ELSE`);
          walk(b.children || [], depth + 1);
          break;
        case "try":
          lines.push(
            `${pad}TRY (retry: ${b.retryCount ?? 1}, on_error: ${b.onError || "skip"})`
          );
          walk(b.children || [], depth + 1);
          break;
        case "pace":
          lines.push(`${pad}PACE ${b.seconds ?? 3}s`);
          break;
        case "append_table":
          lines.push(
            `${pad}APPEND TO ${b.tableName || "Table_A"} (${b.columnsCsv || "title, url"})${b.dedupeBy ? ` [dedupe by ${b.dedupeBy}]` : ""}`
          );
          break;
        case "confirm":
          lines.push(
            `${pad}CONFIRM "${b.instruction || "Review and approve to continue?"}"${b.tableName ? ` [table: ${b.tableName}]` : ""}`
          );
          break;
        case "handoff":
          lines.push(
            `${pad}HANDOFF "${b.instruction || "Complete manual action in BrowserOS and click Done"}"`
          );
          break;
        case "continue":
          lines.push(`${pad}CONTINUE`);
          break;
        case "break":
          lines.push(`${pad}BREAK`);
          break;
        case "emit":
          lines.push(
            `${pad}EMIT ${b.emitTablesCsv || "all tables"}${b.exportCsv ? " + export CSV" : ""}`
          );
          break;
      }
    }
  };

  walk(blocks, 0);
  return lines.join("\n");
}

export async function verifyPlaybookWithAgent(params: {
  slug: string;
  title: string;
  inputsSchema: PlaybookInputField[];
  blocks: PlaybookBlock[];
  modelId?: string;
  profileId?: string;
}): Promise<{
  walkthrough: string;
  concerns: string[];
  suggestedBlocks: PlaybookBlock[] | null;
  suggestedPseudoCode: string | null;
}> {
  const lease = await providerPool.acquireClient({
    profileId: params.profileId,
    priority: "high",
  });
  const activeModel = params.modelId?.trim() || lease.profile.models[0]?.id;
  if (!activeModel) {
    throw new Error("Configure an AI provider model in Settings first.");
  }

  const now = new Date();
  const pseudo = renderBlocksToPseudoCode(
    params.slug,
    params.inputsSchema,
    params.blocks
  );

  const response = await lease.client.chat.completions.create({
    model: activeModel,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content: `You are MineAI's deterministic Playbook Verifier.
TODAY'S DATE: ${now.toISOString().split("T")[0]} (year ${now.getFullYear()}).
Inspect the user's Scratch-style Playbook block tree before it executes autonomously.

ALLOWED BLOCK TYPES ONLY (never invent new keywords or block types):
"action", "for_each", "while", "if", "elif", "else", "try", "pace", "append_table", "confirm", "handoff", "continue", "break", "emit".

Respond ONLY with valid JSON matching this exact shape (no markdown fences):
{
  "walkthrough": "Concrete step-by-step walkthrough using ONE realistic example item showing which branch runs, what variables/tables get populated, and where it pauses for human confirmation.",
  "concerns": ["Short list of real edge cases or missing safety guards. Empty array if solid."],
  "suggestedBlocks": null OR [ ...improved PlaybookBlock array using ONLY allowed block types... ]
}`,
      },
      {
        role: "user",
        content: `PLAYBOOK TITLE: ${params.title}\nPSEUDO-CODE MIRROR:\n${pseudo}\n\nRAW BLOCKS JSON:\n${JSON.stringify(params.blocks, null, 2)}`,
      },
    ],
  });

  const raw = (response.choices[0]?.message?.content || "").trim();
  const extracted = extractJsonFromModelOutput(raw) as {
    walkthrough?: string;
    concerns?: unknown[];
    suggestedBlocks?: unknown;
  } | null;

  const suggestedBlocks =
    extracted && Array.isArray(extracted.suggestedBlocks)
      ? sanitizePlaybookBlocks(extracted.suggestedBlocks)
      : [];

  return {
    walkthrough:
      extracted?.walkthrough ||
      raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim() ||
      "Playbook parsed cleanly.",
    concerns: Array.isArray(extracted?.concerns)
      ? extracted.concerns.map(String)
      : [],
    suggestedBlocks: suggestedBlocks.length > 0 ? suggestedBlocks : null,
    suggestedPseudoCode:
      suggestedBlocks.length > 0
        ? renderBlocksToPseudoCode(
            params.slug,
            params.inputsSchema,
            suggestedBlocks
          )
        : null,
  };
}

// ============================================================================
// DETERMINISTIC CHECKPOINTED AST RUNNER
// ============================================================================

class LoopSignal {
  constructor(public readonly kind: "continue" | "break") {}
}

function interpolateTemplate(
  text: string,
  inputs: Record<string, string>,
  vars: Record<string, unknown>
): string {
  return text.replace(
    /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g,
    (_, keyPath: string) => {
      if (keyPath in inputs) return inputs[keyPath];
      const parts = keyPath.split(".");
      let cur: unknown = vars;
      for (const p of parts) {
        if (
          cur &&
          typeof cur === "object" &&
          p in (cur as Record<string, unknown>)
        ) {
          cur = (cur as Record<string, unknown>)[p];
        } else {
          return `{{${keyPath}}}`;
        }
      }
      return typeof cur === "string" ? cur : JSON.stringify(cur);
    }
  );
}

function persistRunState(
  runId: string,
  sessionId: string,
  patch: {
    status?: RunStatus;
    cursor?: PlaybookRunCursor;
    vars?: Record<string, unknown>;
    tables?: Record<string, Record<string, unknown>[]>;
    dedupeKeys?: Set<string>;
    pausePrompt?: PausePromptState | null;
    errorText?: string | null;
  }
) {
  const now = new Date().toISOString();
  const row = db
    .prepare(`SELECT * FROM playbook_runs WHERE id = ?`)
    .get(runId) as PlaybookRunRow | undefined;
  if (!row) return;

  db.prepare(
    `UPDATE playbook_runs
     SET status = ?, cursor_json = ?, vars_json = ?, tables_json = ?, dedupe_keys_json = ?,
         pause_prompt_json = ?, error_text = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    patch.status ?? row.status,
    patch.cursor ? JSON.stringify(patch.cursor) : row.cursor_json,
    patch.vars ? JSON.stringify(patch.vars) : row.vars_json,
    patch.tables ? JSON.stringify(patch.tables) : row.tables_json,
    patch.dedupeKeys
      ? JSON.stringify(Array.from(patch.dedupeKeys))
      : row.dedupe_keys_json,
    patch.pausePrompt !== undefined
      ? patch.pausePrompt
        ? JSON.stringify(patch.pausePrompt)
        : null
      : row.pause_prompt_json,
    patch.errorText !== undefined ? patch.errorText : row.error_text,
    now,
    runId
  );

  const dto = getRunById(runId);
  eventHub.emit("run_status", {
    runId,
    sessionId,
    status: dto?.status,
    run: dto,
  });
}

function buildMarkdownTables(
  tables: Record<string, Record<string, unknown>[]>,
  tableNames: string[]
): string {
  const chosen = tableNames.length > 0 ? tableNames : Object.keys(tables);
  if (chosen.length === 0) return "_No table rows accumulated._";

  const sections: string[] = [];
  for (const name of chosen) {
    const rows = tables[name] || [];
    sections.push(
      `### ${name} (${rows.length} row${rows.length === 1 ? "" : "s"})`
    );
    if (rows.length === 0) {
      sections.push("_No matching entries._");
      continue;
    }
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const header = `| ${cols.join(" | ")} |`;
    const sep = `| ${cols.map(() => "---").join(" | ")} |`;
    const body = rows.map(
      (r) =>
        `| ${cols
          .map((c) =>
            String(r[c] ?? "")
              .replace(/\|/g, "\\|")
              .replace(/\r?\n/g, " ")
          )
          .join(" | ")} |`
    );
    sections.push([header, sep, ...body].join("\n"));
  }
  return sections.join("\n\n");
}

function writeCsvArtifacts(
  sessionId: string,
  tables: Record<string, Record<string, unknown>[]>,
  tableNames: string[]
): ArtifactRef[] {
  const chosen = tableNames.length > 0 ? tableNames : Object.keys(tables);
  const wsDir = ensureSessionWorkspace(sessionId);
  const out: ArtifactRef[] = [];

  for (const name of chosen) {
    const rows = tables[name] || [];
    if (rows.length === 0) continue;
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const esc = (v: unknown) => {
      const s = String(v ?? "");
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [
      cols.map(esc).join(","),
      ...rows.map((r) => cols.map((c) => esc(r[c])).join(",")),
    ].join("\n");

    const safeName = `${name.replace(/[^a-zA-Z0-9_-]/g, "_")}.csv`;
    const abs = path.join(wsDir, safeName);
    fs.writeFileSync(abs, csv, "utf8");
    out.push(buildArtifactRef(sessionId, safeName, abs));
  }
  return out;
}

function coerceToArray(val: unknown): unknown[] {
  if (Array.isArray(val)) return val;
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items;
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

function looksLikeLeakedToolCall(text: string): boolean {
  return /<tool_call>|<function=|<\|tool_call_begin\|>|\[TOOL_CALLS\]/i.test(
    text
  );
}

function getVarByPath(
  vars: Record<string, unknown>,
  dottedPath: string
): unknown {
  const parts = dottedPath.trim().split(".");
  let cur: unknown = vars;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

/**
 * Evaluates simple expressions like `vetted.tier == 'tier1_direct_outreach'` deterministically.
 * Returns null for natural-language conditions so the LLM evaluates those instead.
 */
function evaluateSimpleCondition(
  condition: string,
  vars: Record<string, unknown>
): boolean | null {
  const m = condition
    .trim()
    .match(/^([a-zA-Z0-9_.]+)\s*(===|==|!==|!=)\s*['"]([^'"]+)['"]$/);
  if (!m) return null;
  const actual = getVarByPath(vars, m[1]);
  const actualStr = actual === undefined || actual === null ? "" : String(actual).trim();
  const expected = m[3].trim();
  return m[2] === "==" || m[2] === "==="
    ? actualStr === expected
    : actualStr !== expected;
}

/**
 * Copies matching fields directly from recent object variables (e.g. `vetted`, `item`, `job`)
 * to avoid an unnecessary LLM call inside `append_table`.
 */
function tryFastBuildTableRow(
  cols: string[],
  vars: Record<string, unknown>
): Record<string, unknown> | null {
  const sources: Record<string, unknown>[] = [];
  for (const preferred of ["vetted", "item", "job"]) {
    const v = vars[preferred];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      sources.push(v as Record<string, unknown>);
    }
  }
  if (sources.length === 0) return null;

  const row: Record<string, unknown> = {};
  let hits = 0;
  for (const col of cols) {
    let val: unknown = "";
    for (const src of sources) {
      if (col in src && src[col] !== undefined && src[col] !== null && String(src[col]).trim() !== "") {
        val = src[col];
        hits++;
        break;
      }
    }
    row[col] = val;
  }

  return hits >= Math.ceil(cols.length * 0.5) ? row : null;
}

async function executeMicroStepLLM(params: {
  sessionId: string;
  profileId?: string;
  modelId?: string;
  instruction: string;
  inputs: Record<string, string>;
  vars: Record<string, unknown>;
  expectJsonMode?: "boolean" | "array" | "object" | "any";
  useBrowser: boolean;
  useSandbox: boolean;
  sandboxOffline: boolean;
  useVault: boolean;
  signal: AbortSignal;
  onLog?: (msg: string) => void;
}): Promise<unknown> {
  const lease = await providerPool.acquireClient({
    profileId: params.profileId,
    priority: "normal",
    signal: params.signal,
  });

  const requestedModel = params.modelId?.trim() || "";
  const profileModels = lease.profile.models;
  const activeModel =
    requestedModel &&
    (profileModels.length === 0 ||
      profileModels.some((m) => m.id === requestedModel))
      ? requestedModel
      : profileModels[0]?.id || requestedModel;

  if (!activeModel) throw new Error("No model configured in active provider.");

  const now = new Date();
  const modelMeta = lease.profile.models.find((m) => m.id === activeModel);
  const canSeeImages = modelMeta?.visionImg ?? false;

  const vaultCtx = params.useVault
    ? buildStrictVaultPromptContext(params.sessionId)
    : { promptBlock: "", hasChunkedFiles: false, checkedIds: [] };

  const forbidBrowser =
    /\b(do not use browseros|without browseros|web_search only)\b/i.test(
      params.instruction
    );
  const browserConnected =
    params.useBrowser && !forbidBrowser && (await browserOs.ensureConnected());
  const activeTools: ChatCompletionTool[] = [];

  if (browserConnected) {
    activeTools.push(...browserOs.getOpenAiTools({ allowVision: canSeeImages }));
  }
  activeTools.push(createWebSearchToolSchema(now), READ_ARTIFACT_TOOL_SCHEMA);
  if (params.useSandbox) {
    activeTools.push(SANDBOX_EXEC_TOOL_SCHEMA);
  }
  if (params.useVault && vaultCtx.hasChunkedFiles) {
    activeTools.push(VAULT_SEARCH_TOOL_SCHEMA);
  }

  const jsonContract =
    params.expectJsonMode === "boolean"
      ? `FINAL OUTPUT CONTRACT: Respond ONLY with valid JSON: {"result": true} or {"result": false}.`
      : params.expectJsonMode === "array"
        ? `FINAL OUTPUT CONTRACT: Respond ONLY with valid JSON: {"items": [ ...array of objects... ]}. Even if only 1 item is found, wrap it in {"items": [...]}.`
        : params.expectJsonMode === "object"
          ? `FINAL OUTPUT CONTRACT: Respond ONLY with a single valid JSON object containing the exact requested keys.`
          : `Return a concise result (valid JSON if structured data was requested).`;

  const messages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content: `You are MineAI executing ONE step of a deterministic Mine Playbook inside a fresh micro-context.
TODAY'S EXACT DATE: ${now.toISOString().split("T")[0]} (year ${now.getFullYear()}). Always use ${now.getFullYear()} for current/latest queries.
${browserConnected ? loadBrowserSkillPrompt() : "BrowserOS neo is not active for this step; use web_search for public lookups."}
${vaultCtx.promptBlock ? `\n${vaultCtx.promptBlock}\n` : ""}
CURRENT INPUTS: ${JSON.stringify(params.inputs)}
CURRENT LOOP VARIABLES: ${JSON.stringify(params.vars).slice(0, 6000)}

${jsonContract}`,
    },
    {
      role: "user",
      content: params.instruction,
    },
  ];

  let finalContent = "";
  const MAX_HOPS = 12;
  let lastSandboxStdout = "";
  const toolEvidence: string[] = [];

  for (let hop = 1; hop <= MAX_HOPS; hop++) {
    if (params.signal.aborted) throw new Error("Run cancelled");

    const stepLease =
      hop === 1
        ? lease
        : await providerPool.acquireClient({
            profileId: params.profileId,
            priority: "normal",
            signal: params.signal,
          });

    // Final hop forces synthesis without further tool calls so output is never empty
    const allowToolsThisHop = hop < MAX_HOPS && activeTools.length > 0;
    if (!allowToolsThisHop && hop > 1) {
      messages.push({
        role: "user",
        content: `STOP calling tools now. Do NOT output <tool_call> or any XML tags. Using ONLY the information already gathered above, return your final answer now. ${jsonContract}`,
      });
    }

    let resp;
    try {
      resp = await stepLease.client.chat.completions.create(
        {
          model: activeModel,
          messages,
          ...(allowToolsThisHop
            ? { tools: activeTools, tool_choice: "auto" as const }
            : {}),
          temperature: 0.15,
        },
        { signal: params.signal }
      );
    } catch (err: unknown) {
      const status =
        typeof err === "object" && err !== null && "status" in err
          ? Number((err as { status?: unknown }).status)
          : undefined;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const wrapped = new Error(
        `LLM API error (${status ?? "network"}) for model "${activeModel}" at ${lease.profile.baseUrl}/chat/completions: ${rawMsg}`
      ) as Error & { fatalProviderError?: boolean };
      if (status === 401 || status === 403 || status === 404) {
        wrapped.fatalProviderError = true;
      }
      throw wrapped;
    }

    const msg = resp.choices[0]?.message;
    if (!msg) break;
    messages.push(msg);

    if (allowToolsThisHop && msg.tool_calls && msg.tool_calls.length > 0) {
      for (const tc of msg.tool_calls) {
        if (tc.type !== "function") continue;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function.arguments || "{}") as Record<
            string,
            unknown
          >;
        } catch {
          args = {};
        }

        if (tc.function.name === "web_search") {
          const queries = Array.isArray(args.queries)
            ? args.queries.map(String)
            : [params.instruction.slice(0, 120)];
          params.onLog?.(`web_search: ${queries.join(" | ").slice(0, 90)}`);
          const { results } = await executeParallelWebSearch(queries, 3);
          params.onLog?.(`web_search -> ${results.length} hit(s)`);
          const content =
            results
              .map(
                (r, idx) =>
                  `[${idx + 1}] ${r.title} (${r.url})\n${(r.markdownContent || r.snippet).slice(0, 1500)}`
              )
              .join("\n\n---\n\n") || "No results.";
          toolEvidence.push(`[${tc.function.name}] ${content.slice(0, 2500)}`);
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content,
          });
        } else if (browserOs.isBrowserTool(tc.function.name)) {
          const shortTool = tc.function.name.replace(/^browseros__/, "");
          const argPreview =
            typeof args.url === "string"
              ? args.url
              : typeof args.action === "string"
                ? args.action
                : "";
          params.onLog?.(
            `browseros.${shortTool}${argPreview ? ` (${argPreview.slice(0, 60)})` : ""}`
          );
          const bRes = await browserOs.callTool({
            prefixedName: tc.function.name,
            args,
            sessionId: params.sessionId,
            allowVision: canSeeImages,
          });
          params.onLog?.(
            `browseros.${shortTool} -> ${bRes.isError ? "ERROR: " + bRes.summary.slice(0, 80) : `${bRes.textOutput.length} chars`}`
          );
          toolEvidence.push(
            `[${tc.function.name}] ${bRes.textOutput.slice(0, 2500)}`
          );
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: bRes.textOutput,
          });
        } else if (tc.function.name === "read_artifact") {
          const rel = String(args.relative_path || "");
          params.onLog?.(`read_artifact (${rel})`);
          try {
            const content = readWorkspaceTextArtifact(
              params.sessionId,
              rel,
              Number(args.start_line || 1),
              Number(args.max_lines || 200)
            );
            toolEvidence.push(`[${tc.function.name}] ${content.slice(0, 2500)}`);
            messages.push({ role: "tool", tool_call_id: tc.id, content });
          } catch (e: unknown) {
            const content = `Error: ${e instanceof Error ? e.message : String(e)}`;
            toolEvidence.push(`[${tc.function.name}] ${content.slice(0, 2500)}`);
            messages.push({
              role: "tool",
              tool_call_id: tc.id,
              content,
            });
          }
        } else if (tc.function.name === "sandbox_exec") {
          const lang = String(args.language || "python") as
            | "python"
            | "go"
            | "typst"
            | "ffmpeg";
          params.onLog?.(`sandbox_exec (${lang}) running...`);
          const sRes = await runSandboxExec({
            sessionId: params.sessionId,
            language: lang,
            code: typeof args.code === "string" ? args.code : undefined,
            args: Array.isArray(args.args) ? args.args.map(String) : undefined,
            offline: params.sandboxOffline,
            syncVault: params.useVault,
            signal: params.signal,
          });
          lastSandboxStdout = sRes.stdout || "";
          params.onLog?.(
            `sandbox_exec (${lang}) -> exit ${sRes.exitCode} (${(sRes.durationMs / 1000).toFixed(1)}s${sRes.exitCode !== 0 && sRes.stderr ? `: ${sRes.stderr.slice(0, 100)}` : ""})`
          );
          const content = `Exit ${sRes.exitCode}\n${sRes.stdout}\n${sRes.stderr}`;
          toolEvidence.push(`[${tc.function.name}] ${content.slice(0, 2500)}`);
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content,
          });
        } else if (tc.function.name === "search_vault") {
          params.onLog?.(`search_vault: ${String(args.query || "").slice(0, 70)}`);
          const hits = await searchCheckedVault({
            allowedFileIds: vaultCtx.checkedIds,
            query: String(args.query || params.instruction),
            topK: 4,
          });
          const content = hits.map((h) => `[${h.filename}] ${h.content}`).join("\n\n");
          toolEvidence.push(`[${tc.function.name}] ${content.slice(0, 2500)}`);
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content,
          });
        }
      }
      continue;
    }

    finalContent = (msg.content || "").trim();
    break;
  }

  let parsed = looksLikeLeakedToolCall(finalContent)
    ? null
    : extractJsonFromModelOutput(finalContent);

  if (
    parsed === null &&
    (params.expectJsonMode === "object" ||
      params.expectJsonMode === "array" ||
      params.expectJsonMode === "boolean") &&
    (looksLikeLeakedToolCall(finalContent) || toolEvidence.length > 0)
  ) {
    params.onLog?.("synthesizing clean JSON from gathered evidence...");
    const synthLease = await providerPool.acquireClient({
      profileId: params.profileId,
      priority: "normal",
      signal: params.signal,
    });
    const synthResp = await synthLease.client.chat.completions.create(
      {
        model: activeModel,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: `You are a strict JSON formatter. You have NO tools. Never output XML or <tool_call>. ${jsonContract}`,
          },
          {
            role: "user",
            content: `TASK:\n${params.instruction}\n\nVARIABLES:\n${JSON.stringify(params.vars).slice(0, 4000)}\n\nCOLLECTED TOOL EVIDENCE:\n${toolEvidence.slice(-6).join("\n\n---\n\n").slice(0, 12000)}\n\nOutput ONLY the valid JSON now.`,
          },
        ],
      },
      { signal: params.signal }
    );
    finalContent = (synthResp.choices[0]?.message?.content || "").trim();
    parsed = looksLikeLeakedToolCall(finalContent)
      ? null
      : extractJsonFromModelOutput(finalContent);
  }
  const cleanedText = finalContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();

  if (params.expectJsonMode === "boolean") {
    if (parsed && typeof parsed === "object" && "result" in (parsed as Record<string, unknown>)) {
      return Boolean((parsed as Record<string, unknown>).result);
    }
    if (typeof parsed === "boolean") return parsed;
    return /\btrue\b/i.test(cleanedText);
  }

  if (params.expectJsonMode === "array") {
    const direct = coerceToArray(parsed);
    if (direct.length > 0) return direct;
    if (lastSandboxStdout.trim()) {
      const fromSandbox = coerceToArray(
        extractJsonFromModelOutput(lastSandboxStdout)
      );
      if (fromSandbox.length > 0) return fromSandbox;
    }
    return direct;
  }

  if (params.expectJsonMode === "object") {
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return { value: cleanedText };
  }

  return parsed ?? cleanedText;
}

export function startPlaybookRun(params: {
  playbookId: string;
  sessionId: string;
  inputs: Record<string, string>;
  modelId?: string;
  profileId?: string;
  useBrowser?: boolean;
  useSandbox?: boolean;
  useVault?: boolean;
}): PlaybookRunDTO {
  const pbRow = db
    .prepare(`SELECT * FROM playbooks WHERE id = ?`)
    .get(params.playbookId) as PlaybookRow | undefined;
  if (!pbRow) throw new Error("Playbook not found.");

  const pb = rowToPlaybookDTO(pbRow);
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  const mergedInputs: Record<string, string> = {};
  for (const field of pb.inputsSchema) {
    mergedInputs[field.key] = params.inputs[field.key] ?? field.defaultValue;
  }
  for (const [k, v] of Object.entries(params.inputs)) {
    mergedInputs[k] = v;
  }

  const initialCursor: PlaybookRunCursor = {
    currentStepLabel: `Starting ${pb.slug}...`,
    completedSteps: 0,
    logs: [`Initialized run for /${pb.slug}`],
  };

  db.prepare(
    `INSERT INTO playbook_runs
      (id, playbook_id, session_id, status, cursor_json, inputs_json, vars_json, tables_json, dedupe_keys_json, pause_prompt_json, error_text, created_at, updated_at)
     VALUES (?, ?, ?, 'running', ?, ?, '{}', '{}', '[]', NULL, NULL, ?, ?)`
  ).run(
    runId,
    pb.id,
    params.sessionId,
    JSON.stringify(initialCursor),
    JSON.stringify(mergedInputs),
    now,
    now
  );

  const sessionRow = db
    .prepare(`SELECT project_id, sandbox_offline FROM sessions WHERE id = ?`)
    .get(params.sessionId) as
    | { project_id: string | null; sandbox_offline: number }
    | undefined;

  const control: ActiveRunControl = { abort: new AbortController() };
  activeRuns.set(runId, control);

  const initialDto = getRunById(runId)!;
  eventHub.emit("run_status", {
    runId,
    sessionId: params.sessionId,
    status: "running",
    run: initialDto,
  });

  void executeRunLoop({
    runId,
    playbook: pb,
    sessionId: params.sessionId,
    projectId: sessionRow?.project_id ?? null,
    sandboxOffline: Boolean(sessionRow?.sandbox_offline),
    inputs: mergedInputs,
    modelId: params.modelId,
    profileId: params.profileId,
    useBrowser: params.useBrowser ?? true,
    useSandbox: params.useSandbox ?? true,
    useVault: params.useVault ?? true,
    control,
  });

  return initialDto;
}

export function resumePlaybookRun(
  runId: string,
  payload: {
    approved: boolean;
    selectedRowIndices?: number[];
    note?: string;
  }
): PlaybookRunDTO | null {
  const control = activeRuns.get(runId);
  if (control?.resumeResolver) {
    const resolver = control.resumeResolver;
    control.resumeResolver = undefined;
    resolver(payload);
  }
  return getRunById(runId);
}

export function stopPlaybookRun(runId: string): PlaybookRunDTO | null {
  const control = activeRuns.get(runId);
  if (control) {
    control.abort.abort();
    if (control.resumeResolver) {
      control.resumeResolver({ approved: false });
      control.resumeResolver = undefined;
    }
    activeRuns.delete(runId);
  }
  const existing = getRunById(runId);
  if (
    existing &&
    (existing.status === "running" ||
      existing.status === "paused" ||
      existing.status === "queued_browser")
  ) {
    persistRunState(runId, existing.sessionId, {
      status: "cancelled",
      pausePrompt: null,
    });
  }
  return getRunById(runId);
}

async function executeRunLoop(ctx: {
  runId: string;
  playbook: PlaybookDTO;
  sessionId: string;
  projectId: string | null;
  sandboxOffline: boolean;
  inputs: Record<string, string>;
  modelId?: string;
  profileId?: string;
  useBrowser: boolean;
  useSandbox: boolean;
  useVault: boolean;
  control: ActiveRunControl;
}) {
  const arraySourceVars = collectForEachSourceVars(ctx.playbook.blocks);
  const cursor: PlaybookRunCursor = {
    completedSteps: 0,
    logs: [`Started /${ctx.playbook.slug}`],
  };
  const vars: Record<string, unknown> = {};
  const tables: Record<string, Record<string, unknown>[]> = {};
  const dedupeKeys = new Set<string>();
  const emittedArtifacts: ArtifactRef[] = [];
  let emittedSummaryMd = "";
  let releaseBrowserLock: (() => void) | null = null;

  const logStep = (msg: string, blockId?: string) => {
    cursor.currentBlockId = blockId;
    cursor.currentStepLabel = msg;
    cursor.logs = [...cursor.logs.slice(-29), msg];
    persistRunState(ctx.runId, ctx.sessionId, {
      status: "running",
      cursor,
      vars,
      tables,
      dedupeKeys,
    });
  };

  const waitForHuman = async (
    prompt: PausePromptState
  ): Promise<{
    approved: boolean;
    selectedRowIndices?: number[];
    note?: string;
  }> => {
    persistRunState(ctx.runId, ctx.sessionId, {
      status: "paused",
      cursor,
      vars,
      tables,
      dedupeKeys,
      pausePrompt: prompt,
    });

    const decision = await new Promise<{
      approved: boolean;
      selectedRowIndices?: number[];
      note?: string;
    }>((resolve) => {
      ctx.control.resumeResolver = resolve;
    });

    if (ctx.control.abort.signal.aborted || !decision.approved) {
      throw new Error("Paused run cancelled by user.");
    }

    if (decision.note?.trim()) {
      vars.user_note = decision.note.trim();
    }
    if (
      prompt.tableName &&
      Array.isArray(decision.selectedRowIndices) &&
      tables[prompt.tableName]
    ) {
      const filtered = decision.selectedRowIndices
        .map((i) => tables[prompt.tableName!]?.[i])
        .filter((r): r is Record<string, unknown> => Boolean(r));
      tables[prompt.tableName] = filtered;
      vars.approved_rows = filtered;
    }

    persistRunState(ctx.runId, ctx.sessionId, {
      status: "running",
      pausePrompt: null,
      vars,
      tables,
    });
    return decision;
  };

  const runBlockList = async (blocks: PlaybookBlock[]): Promise<void> => {
    let lastBranchTaken = false;

    for (let i = 0; i < blocks.length; i++) {
      if (ctx.control.abort.signal.aborted) throw new Error("Run cancelled");
      const block = blocks[i];

      if (block.type !== "elif" && block.type !== "else") {
        lastBranchTaken = false;
      }

      switch (block.type) {
        case "action": {
          const text = interpolateTemplate(
            block.instruction || "",
            ctx.inputs,
            vars
          );
          const saveKey = block.saveAs?.trim() || "";
          const mustBeArray =
            (saveKey !== "" && arraySourceVars.has(saveKey)) ||
            /\b(list|listings|rows|items|urls|posts|startups|jobs|candidates|raw_)\b/i.test(
              saveKey
            );
          const wantsObject =
            !mustBeArray &&
            /return only valid json:\s*\{/i.test(text);

          logStep(`DO: ${text.slice(0, 72)}`, block.id);
          let result = await executeMicroStepLLM({
            sessionId: ctx.sessionId,
            profileId: ctx.profileId,
            modelId: ctx.modelId,
            instruction: text,
            inputs: ctx.inputs,
            vars,
            expectJsonMode: mustBeArray ? "array" : wantsObject ? "object" : "any",
            useBrowser: ctx.useBrowser,
            useSandbox: ctx.useSandbox,
            sandboxOffline: ctx.sandboxOffline,
            useVault: ctx.useVault,
            signal: ctx.control.abort.signal,
            onLog: (m) => logStep(`  ↳ ${m}`, block.id),
          });

          // Disk recovery: if a Python script wrote _<saveKey>.json directly into the workspace
          if (saveKey && mustBeArray && coerceToArray(result).length === 0) {
            const wsDir = ensureSessionWorkspace(ctx.sessionId);
            const diskCandidates = [
              path.join(wsDir, `_${saveKey}.json`),
              path.join(wsDir, `${saveKey}.json`),
            ];
            for (const f of diskCandidates) {
              if (fs.existsSync(f)) {
                try {
                  const diskParsed = JSON.parse(fs.readFileSync(f, "utf8"));
                  const coerced = coerceToArray(diskParsed);
                  if (coerced.length > 0) {
                    result = coerced;
                    logStep(
                      `Loaded ${coerced.length} item(s) from ${path.basename(f)}`,
                      block.id
                    );
                    break;
                  }
                } catch {
                  // ignore invalid file
                }
              }
            }
          }

          if (saveKey) {
            vars[saveKey] = result;
            // Deterministically persist every saved variable to ./workspace/<sessionId>/_vars/
            const varsDir = path.join(
              ensureSessionWorkspace(ctx.sessionId),
              "_vars"
            );
            if (!fs.existsSync(varsDir)) {
              fs.mkdirSync(varsDir, { recursive: true });
            }
            const safeVarFile = saveKey.replace(/[^a-zA-Z0-9_-]/g, "_");
            fs.writeFileSync(
              path.join(varsDir, `${safeVarFile}.json`),
              JSON.stringify(result, null, 2),
              "utf8"
            );

            if (Array.isArray(result)) {
              logStep(
                `Saved ${result.length} item(s) into "${saveKey}"`,
                block.id
              );
            } else {
              logStep(
                `Saved "${saveKey}": ${String(typeof result === "string" ? result : JSON.stringify(result)).slice(0, 90)}`,
                block.id
              );
            }
          }
          cursor.completedSteps++;
          persistRunState(ctx.runId, ctx.sessionId, {
            cursor,
            vars,
            tables,
            dedupeKeys,
          });
          break;
        }

        case "for_each": {
          const srcKey = (block.sourceVar || "items").trim();
          const itemKey = (block.itemVar || "item").trim();
          const collection = coerceToArray(vars[srcKey]);
          cursor.totalIterations = collection.length;

          if (collection.length === 0) {
            logStep(
              `FOR EACH skipped: "${srcKey}" contained 0 items`,
              block.id
            );
            break;
          }

          for (let idx = 0; idx < collection.length; idx++) {
            if (ctx.control.abort.signal.aborted) throw new Error("Run cancelled");
            const item = collection[idx];
            cursor.iteration = idx + 1;

            if (block.dedupeBy && item && typeof item === "object") {
              const dVal = String(
                (item as Record<string, unknown>)[block.dedupeBy] ?? ""
              ).trim();
              if (dVal && dedupeKeys.has(dVal)) {
                logStep(`Skipped duplicate (${dVal.slice(0, 40)})`, block.id);
                continue;
              }
              if (dVal) dedupeKeys.add(dVal);
            }

            vars[itemKey] = item;
            logStep(
              `FOR EACH ${itemKey} (${idx + 1}/${collection.length})`,
              block.id
            );

            try {
              await runBlockList(block.children || []);
            } catch (err: unknown) {
              if (err instanceof LoopSignal) {
                if (err.kind === "continue") continue;
                if (err.kind === "break") break;
              }
              const policy = block.onError || "skip";
              const msg = err instanceof Error ? err.message : String(err);
              if (policy === "skip") {
                logStep(`Error on item ${idx + 1} (skipped): ${msg}`, block.id);
                continue;
              }
              if (policy === "pause") {
                await waitForHuman({
                  kind: "error",
                  blockId: block.id,
                  message: `Item ${idx + 1} failed: ${msg}. Approve to continue to next item or Abort.`,
                });
                continue;
              }
              throw err;
            }
          }
          cursor.iteration = undefined;
          cursor.totalIterations = undefined;
          break;
        }

        case "while": {
          const ceiling = Math.max(1, Math.min(50, block.maxIterations || 10));
          for (let iter = 1; iter <= ceiling; iter++) {
            if (ctx.control.abort.signal.aborted) throw new Error("Run cancelled");
            const cond = interpolateTemplate(
              block.condition || "",
              ctx.inputs,
              vars
            );
            const passed = Boolean(
              await executeMicroStepLLM({
                sessionId: ctx.sessionId,
                profileId: ctx.profileId,
                modelId: ctx.modelId,
                instruction: `Evaluate whether this condition is true right now: ${cond}`,
                inputs: ctx.inputs,
                vars,
                expectJsonMode: "boolean",
                useBrowser: false,
                useSandbox: false,
                sandboxOffline: true,
                useVault: false,
                signal: ctx.control.abort.signal,
              })
            );
            if (!passed) break;
            cursor.iteration = iter;
            cursor.totalIterations = ceiling;
            logStep(`WHILE (${iter}/${ceiling}): ${cond.slice(0, 50)}`, block.id);

            try {
              await runBlockList(block.children || []);
            } catch (err: unknown) {
              if (err instanceof LoopSignal) {
                if (err.kind === "continue") continue;
                if (err.kind === "break") break;
              }
              throw err;
            }
          }
          cursor.iteration = undefined;
          cursor.totalIterations = undefined;
          break;
        }

        case "if":
        case "elif": {
          if (block.type === "elif" && lastBranchTaken) break;
          const cond = interpolateTemplate(
            block.condition || "",
            ctx.inputs,
            vars
          );
          logStep(`${block.type.toUpperCase()}: ${cond.slice(0, 60)}`, block.id);
          const fastBool = evaluateSimpleCondition(cond, vars);
          const passed =
            fastBool !== null
              ? fastBool
              : Boolean(
                  await executeMicroStepLLM({
                    sessionId: ctx.sessionId,
                    profileId: ctx.profileId,
                    modelId: ctx.modelId,
                    instruction: `Evaluate strictly if the following condition holds given CURRENT LOOP VARIABLES: ${cond}`,
                    inputs: ctx.inputs,
                    vars,
                    expectJsonMode: "boolean",
                    useBrowser: false,
                    useSandbox: false,
                    sandboxOffline: true,
                    useVault: false,
                    signal: ctx.control.abort.signal,
                  })
                );
          if (passed) {
            lastBranchTaken = true;
            await runBlockList(block.children || []);
          }
          break;
        }

        case "else": {
          if (!lastBranchTaken) {
            logStep("ELSE branch entered", block.id);
            await runBlockList(block.children || []);
            lastBranchTaken = true;
          }
          break;
        }

        case "try": {
          const maxAttempts = Math.max(1, (block.retryCount ?? 1) + 1);
          let lastErr: unknown;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              await runBlockList(block.children || []);
              lastErr = undefined;
              break;
            } catch (err: unknown) {
              if (err instanceof LoopSignal) throw err;
              if (
                typeof err === "object" &&
                err !== null &&
                "fatalProviderError" in err &&
                (err as { fatalProviderError?: boolean }).fatalProviderError
              ) {
                throw err;
              }
              lastErr = err;
              const detail = err instanceof Error ? err.message : String(err);
              logStep(
                `TRY attempt ${attempt}/${maxAttempts} failed: ${detail.slice(0, 120)}`,
                block.id
              );
            }
          }
          if (lastErr) {
            const policy = block.onError || "skip";
            if (policy === "stop") throw lastErr;
            if (policy === "pause") {
              await waitForHuman({
                kind: "error",
                blockId: block.id,
                message: `Try block failed after ${maxAttempts} attempt(s): ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
              });
            }
          }
          break;
        }

        case "pace": {
          const sec = Math.max(1, Math.min(60, block.seconds ?? 3));
          const ms = Math.round(sec * 1000 * (0.85 + Math.random() * 0.3));
          logStep(`Pacing ${(ms / 1000).toFixed(1)}s...`, block.id);
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, ms);
            ctx.control.abort.signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                reject(new Error("Run cancelled"));
              },
              { once: true }
            );
          });
          break;
        }

        case "append_table": {
          const tName = (block.tableName || "Table_A").trim();
          const cols = (block.columnsCsv || "title, details, link")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);

          logStep(`Appending row to ${tName}`, block.id);
          const fastRow = tryFastBuildTableRow(cols, vars);
          const rowObj = (fastRow ||
            (await executeMicroStepLLM({
              sessionId: ctx.sessionId,
              profileId: ctx.profileId,
              modelId: ctx.modelId,
              instruction: `Build ONE JSON object with exact keys [${cols.join(", ")}] extracted from CURRENT LOOP VARIABLES.${block.instruction ? ` Additional rule: ${interpolateTemplate(block.instruction, ctx.inputs, vars)}` : ""}`,
              inputs: ctx.inputs,
              vars,
              expectJsonMode: "object",
              useBrowser: false,
              useSandbox: false,
              sandboxOffline: true,
              useVault: false,
              signal: ctx.control.abort.signal,
            }))) as Record<string, unknown>;

          if (block.dedupeBy) {
            const key = `${tName}::${String(rowObj[block.dedupeBy] ?? "").trim()}`;
            if (key !== `${tName}::` && dedupeKeys.has(key)) {
              logStep(`Deduplicated row in ${tName}`, block.id);
              break;
            }
            if (key !== `${tName}::`) dedupeKeys.add(key);
          }

          if (!tables[tName]) tables[tName] = [];
          tables[tName].push(rowObj);
          cursor.completedSteps++;
          persistRunState(ctx.runId, ctx.sessionId, {
            cursor,
            vars,
            tables,
            dedupeKeys,
          });
          break;
        }

        case "confirm": {
          const msg = interpolateTemplate(
            block.instruction ||
              "Review accumulated progress and approve to continue?",
            ctx.inputs,
            vars
          );
          const requestedTable = block.tableName?.trim();
          const firstNonEmpty = Object.keys(tables).find(
            (k) => (tables[k]?.length || 0) > 0
          );
          const tName =
            requestedTable && (tables[requestedTable]?.length || 0) > 0
              ? requestedTable
              : firstNonEmpty || requestedTable || Object.keys(tables)[0];

          const stepSummaries = Object.entries(vars)
            .filter(([k]) => k !== "approved_rows" && k !== "user_note")
            .map(([key, val]) => ({
              key,
              summary: Array.isArray(val)
                ? `${val.length} item(s)`
                : typeof val === "string"
                  ? val.slice(0, 140)
                  : JSON.stringify(val).slice(0, 140),
            }));

          await waitForHuman({
            kind: "confirm",
            blockId: block.id,
            message: msg,
            tableName: tName,
            rows: tName ? tables[tName] || [] : [],
            allTables: tables,
            stepSummaries,
            recentLogs: cursor.logs.slice(-10),
          });
          break;
        }

        case "handoff": {
          const msg = interpolateTemplate(
            block.instruction ||
              "Complete the manual action in BrowserOS neo, then click Done to resume.",
            ctx.inputs,
            vars
          );
          await waitForHuman({
            kind: "handoff",
            blockId: block.id,
            message: msg,
          });
          break;
        }

        case "continue":
          throw new LoopSignal("continue");

        case "break":
          throw new LoopSignal("break");

        case "emit": {
          const names = (block.emitTablesCsv || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          emittedSummaryMd = buildMarkdownTables(tables, names);
          if (block.exportCsv) {
            emittedArtifacts.push(
              ...writeCsvArtifacts(ctx.sessionId, tables, names)
            );
          }
          logStep("Emitted output tables", block.id);
          break;
        }
      }
    }
  };

  try {
    // Auto-wake BrowserOS neo if requested & executable exists
    if (ctx.useBrowser) {
      let connected = await browserOs.ensureConnected();
      if (!connected && browserOs.getStatus().resolvedExePath) {
        logStep("Waking BrowserOS neo for playbook...");
        const wake = await browserOs.launchAndConnect();
        connected = wake.status.connected;
      }
      if (connected) {
        releaseBrowserLock = await browserOs.acquireLock({
          ownerId: `run:${ctx.runId}`,
          ownerLabel: `Playbook: ${ctx.playbook.slug}`,
          signal: ctx.control.abort.signal,
          onQueued: (owner, pos) => {
            cursor.currentStepLabel = `Queued for BrowserOS (in use by ${owner.label}, #${pos})`;
            persistRunState(ctx.runId, ctx.sessionId, {
              status: "queued_browser",
              cursor,
            });
          },
        });
      }
    }

    await runBlockList(ctx.playbook.blocks);

    if (!emittedSummaryMd && Object.keys(tables).length > 0) {
      emittedSummaryMd = buildMarkdownTables(tables, []);
    }

    const finalMarkdown = `**Playbook \`/${ctx.playbook.slug}\` completed** (${cursor.completedSteps} step(s)).\n\n${emittedSummaryMd || "All steps finished cleanly."}`;

    await saveMessage({
      sessionId: ctx.sessionId,
      projectId: ctx.projectId,
      role: "assistant",
      content: finalMarkdown,
      artifacts: emittedArtifacts,
      inEpisodic: true,
    });

    persistRunState(ctx.runId, ctx.sessionId, {
      status: "done",
      cursor: { ...cursor, currentStepLabel: "Completed" },
      vars,
      tables,
      dedupeKeys,
      pausePrompt: null,
    });
    eventHub.emit("session_updated", { sessionId: ctx.sessionId });
  } catch (err: unknown) {
    const cancelled = ctx.control.abort.signal.aborted;
    const msg = err instanceof Error ? err.message : String(err);
    persistRunState(ctx.runId, ctx.sessionId, {
      status: cancelled ? "cancelled" : "failed",
      pausePrompt: null,
      errorText: cancelled ? null : msg,
      cursor: {
        ...cursor,
        currentStepLabel: cancelled ? "Cancelled" : `Failed: ${msg}`,
      },
    });
  } finally {
    releaseBrowserLock?.();
    activeRuns.delete(ctx.runId);
  }
}
