import Database from "better-sqlite3";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { encryptSecret } from "./crypto";
import type { ModelEntry, SessionToolDefaults } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new Database(path.join(DATA_DIR, "mine.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  -- 1. Provider Profiles (encrypted API keys, X-2 RPM config, per-model IMG/VID flags)
  CREATE TABLE IF NOT EXISTS provider_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_keys_enc TEXT NOT NULL DEFAULT '',
    max_rpm INTEGER NOT NULL DEFAULT 40,
    use_models_endpoint INTEGER NOT NULL DEFAULT 0,
    models_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- 2. Projects (Folders grouping chats with shared memory scope & pre-checked Vault files)
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- 3. Persistent Chat Sessions
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT 'New Chat',
    incognito INTEGER NOT NULL DEFAULT 0,
    sandbox_offline INTEGER NOT NULL DEFAULT 0,
    tool_defaults_json TEXT NOT NULL DEFAULT '{"web":true,"browser":false,"sandbox":true,"vault":false}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);

  -- 4. Messages + FTS5 + Granite-R2 Embeddings (strictly scoped by session/project)
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    reasoning TEXT NOT NULL DEFAULT '',
    sources_json TEXT NOT NULL DEFAULT '[]',
    artifacts_json TEXT NOT NULL DEFAULT '[]',
    embedding_json TEXT NOT NULL DEFAULT '[]',
    in_episodic INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);

  CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    content,
    content_rowid='id'
  );

  -- 5. Unified Personal Context Vault (txt, xml, json, pdf)
  CREATE TABLE IF NOT EXISTS vault_files (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    raw_text TEXT NOT NULL DEFAULT '',
    is_chunked INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vault_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id TEXT NOT NULL REFERENCES vault_files(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    embedding_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE INDEX IF NOT EXISTS idx_vault_chunks_file ON vault_chunks(file_id, chunk_index ASC);

  CREATE VIRTUAL TABLE IF NOT EXISTS vault_fts USING fts5(
    content,
    content_rowid='id'
  );

  -- Strict visibility allowlists (unchecked files do not exist to the agent)
  CREATE TABLE IF NOT EXISTS project_vault_links (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id TEXT NOT NULL REFERENCES vault_files(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, file_id)
  );

  CREATE TABLE IF NOT EXISTS session_vault_links (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    file_id TEXT NOT NULL REFERENCES vault_files(id) ON DELETE CASCADE,
    PRIMARY KEY (session_id, file_id)
  );

  -- 6. Scratch-Style Playbooks & Checkpointed Runs
  CREATE TABLE IF NOT EXISTS playbooks (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    blocks_ast_json TEXT NOT NULL DEFAULT '[]',
    inputs_schema_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS playbook_runs (
    id TEXT PRIMARY KEY,
    playbook_id TEXT NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'running',
    cursor_json TEXT NOT NULL DEFAULT '{}',
    inputs_json TEXT NOT NULL DEFAULT '{}',
    vars_json TEXT NOT NULL DEFAULT '{}',
    tables_json TEXT NOT NULL DEFAULT '{}',
    dedupe_keys_json TEXT NOT NULL DEFAULT '[]',
    pause_prompt_json TEXT,
    error_text TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_runs_session ON playbook_runs(session_id, updated_at DESC);

  -- 7. Key-Value App Settings (BrowserOS endpoint/exe path, defaults)
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Safe schema migration for existing data/mine.db installations
const msgCols = db.prepare(`PRAGMA table_info(messages)`).all() as {
  name: string;
}[];
if (!msgCols.some((c) => c.name === "segments_json")) {
  db.exec(`ALTER TABLE messages ADD COLUMN segments_json TEXT NOT NULL DEFAULT '[]'`);
}

export const DEFAULT_TOOL_DEFAULTS: SessionToolDefaults = {
  web: true,
  browser: false,
  sandbox: true,
  vault: false,
};

export function inferModelCapabilities(modelId: string): ModelEntry {
  const lower = modelId.toLowerCase();
  const isUtility =
    /(embed|rerank|whisper|tts|asr|guard|moderation|shield|parse|ocr-only|bge-|e5-|minilm)/.test(
      lower
    );
  const visionImg =
    !isUtility &&
    /(-vl\b|\bvl\b|vision|multimodal|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|gemini|pixtral|llava|qwen2\.5-vl|qwen3-vl|internvl|neva|vila|cosmos)/.test(
      lower
    );
  const visionVid =
    !isUtility &&
    /(gemini|cosmos|qwen2\.5-vl|qwen3-vl|vila|video|-vl-120b)/.test(lower);

  return {
    id: modelId,
    visionImg,
    visionVid,
    pinned: false,
    isUtility,
  };
}

export function getAppSetting(key: string, fallback = ""): string {
  const row = db
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setAppSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

/**
 * One-time migration from legacy .env.local NVIDIA_* vars into encrypted SQLite storage.
 * Never seeds dummy benchmark data.
 */
export function bootstrapDefaultsIfEmpty(): void {
  const existingMcp = getAppSetting("browseros_mcp_url");
  if (!existingMcp) {
    setAppSetting(
      "browseros_mcp_url",
      process.env.BROWSEROS_MCP_URL || "http://127.0.0.1:9210/mcp"
    );
  }

  const count = (
    db.prepare(`SELECT COUNT(*) as c FROM provider_profiles`).get() as {
      c: number;
    }
  ).c;

  if (count > 0) return;

  const rawKeys = (
    process.env.NVIDIA_API_KEYS ||
    process.env.NVIDIA_API_KEY ||
    ""
  )
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

  if (rawKeys.length === 0) return;

  const baseUrl = (
    process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1"
  )
    .trim()
    .replace(/\/+$/, "");

  const envModel = process.env.NVIDIA_MODEL?.trim();
  const initialModelIds = Array.from(
    new Set(
      [
        envModel,
        "poolside/laguna-xs-2.1",
        "nvidia/nemotron-3.5-super-vl-120b-a12b",
      ].filter((m): m is string => Boolean(m))
    )
  );

  const models: ModelEntry[] = initialModelIds.map(inferModelCapabilities);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO provider_profiles
      (id, name, base_url, api_keys_enc, max_rpm, use_models_endpoint, models_json, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    "NVIDIA NIM (Imported)",
    baseUrl,
    encryptSecret(JSON.stringify(rawKeys)),
    40,
    0,
    JSON.stringify(models),
    1,
    now,
    now
  );

  console.log(
    `[mine-daemon] Bootstrapped encrypted NVIDIA NIM profile with ${rawKeys.length} key(s) from env.`
  );
}