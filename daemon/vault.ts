import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { db } from "./db";
import { cosineSimilarity, embedText } from "./embedder";
import { getActivePythonExecutable } from "./runtime";
import type { VaultFileDTO } from "./types";

const execFileAsync = promisify(execFile);

const VAULT_DIR = path.join(process.cwd(), "data", "vault");
const SMALL_FILE_CHAR_THRESHOLD = 12_000;
const CHUNK_TARGET_CHARS = 1800;
const CHUNK_OVERLAP_CHARS = 240;

if (!fs.existsSync(VAULT_DIR)) {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
}

interface VaultFileRow {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  raw_text: string;
  is_chunked: number;
  chunk_count: number;
  summary: string;
  created_at: string;
}

function toDTO(row: VaultFileRow): VaultFileDTO {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    isChunked: Boolean(row.is_chunked),
    chunkCount: row.chunk_count,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

async function extractPdfTextWithPyMuPdf(pdfPath: string): Promise<string> {
  const py = getActivePythonExecutable();
  const script = `
import sys
try:
    import pymupdf as fitz
except ImportError:
    import fitz

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")

doc = fitz.open(sys.argv[1])
parts = []
for idx, page in enumerate(doc):
    text = page.get_text("text").strip()
    if text:
        parts.append(f"## Page {idx + 1}\\n" + text)
print("\\n\\n".join(parts))
`;
  const { stdout } = await execFileAsync(
    py,
    ["-X", "utf8", "-c", script, pdfPath],
    {
      maxBuffer: 25 * 1024 * 1024,
      timeout: 45_000,
      windowsHide: true,
      encoding: "utf8",
      env: {
        ...process.env,
        PYTHONUTF8: "1",
        PYTHONIOENCODING: "utf-8",
      },
    }
  );
  return stdout.trim();
}

function chunkTextStructurally(
  text: string
): { heading: string; content: string }[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const chunks: { heading: string; content: string }[] = [];
  let currentHeading = "Section 1";
  let buffer = "";

  const pushChunk = () => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    chunks.push({ heading: currentHeading, content: trimmed });
  };

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    // Detect Markdown/Page headings
    if (/^#{1,4}\s+.+/.test(trimmed) && trimmed.length < 140) {
      if (buffer.length > 400) {
        pushChunk();
        buffer = "";
      }
      currentHeading = trimmed.replace(/^#+\s*/, "").slice(0, 100);
    }

    if (buffer.length + trimmed.length + 2 > CHUNK_TARGET_CHARS && buffer.length > 0) {
      pushChunk();
      const overlap = buffer.slice(-CHUNK_OVERLAP_CHARS);
      buffer = `${overlap}\n\n${trimmed}`;
    } else {
      buffer = buffer ? `${buffer}\n\n${trimmed}` : trimmed;
    }
  }

  pushChunk();
  return chunks;
}

export function listVaultFiles(): VaultFileDTO[] {
  const rows = db
    .prepare(`SELECT * FROM vault_files ORDER BY created_at DESC`)
    .all() as VaultFileRow[];
  return rows.map(toDTO);
}

export async function ingestVaultFile(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<VaultFileDTO> {
  const safeName = params.filename.replace(/[<>:"/\\|?*]/g, "_").trim() || "file.txt";
  const ext = path.extname(safeName).toLowerCase();
  const allowed = new Set([".txt", ".md", ".xml", ".json", ".csv", ".pdf"]);
  if (!allowed.has(ext)) {
    throw new Error(
      `Unsupported Vault file type "${ext}". Allowed: .txt, .md, .xml, .json, .csv, .pdf`
    );
  }

  const id = crypto.randomUUID();
  const diskPath = path.join(VAULT_DIR, `${id}${ext}`);
  fs.writeFileSync(diskPath, params.buffer);

  let rawText = "";
  if (ext === ".pdf") {
    try {
      rawText = await extractPdfTextWithPyMuPdf(diskPath);
    } catch (err: unknown) {
      fs.rmSync(diskPath, { force: true });
      throw new Error(
        `Failed to parse PDF via PyMuPDF. Open Settings -> BrowserOS & Runtime and click "Bootstrap Python .venv" first. (${err instanceof Error ? err.message : String(err)})`
      );
    }
  } else {
    rawText = params.buffer.toString("utf8");
  }

  const cleanText = rawText.trim();
  const isChunked = cleanText.length >= SMALL_FILE_CHAR_THRESHOLD;
  const chunks = isChunked ? chunkTextStructurally(cleanText) : [];
  const summary = cleanText.replace(/\s+/g, " ").slice(0, 160);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO vault_files
      (id, filename, mime_type, size_bytes, storage_path, raw_text, is_chunked, chunk_count, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    safeName,
    params.mimeType || (ext === ".pdf" ? "application/pdf" : "text/plain"),
    params.buffer.length,
    diskPath,
    isChunked ? "" : cleanText,
    isChunked ? 1 : 0,
    chunks.length,
    summary,
    now
  );

  if (isChunked && chunks.length > 0) {
    const insertChunk = db.prepare(
      `INSERT INTO vault_chunks (file_id, chunk_index, heading, content, embedding_json)
       VALUES (?, ?, ?, ?, ?)`
    );
    const insertFts = db.prepare(
      `INSERT INTO vault_fts (rowid, content) VALUES (?, ?)`
    );

    for (let i = 0; i < chunks.length; i++) {
      const vec = await embedText(chunks[i].content);
      const info = insertChunk.run(
        id,
        i,
        chunks[i].heading,
        chunks[i].content,
        JSON.stringify(vec)
      );
      insertFts.run(Number(info.lastInsertRowid), chunks[i].content);
    }
  }

  const saved = db
    .prepare(`SELECT * FROM vault_files WHERE id = ?`)
    .get(id) as VaultFileRow;
  return toDTO(saved);
}

export function deleteVaultFile(fileId: string): void {
  const row = db
    .prepare(`SELECT storage_path FROM vault_files WHERE id = ?`)
    .get(fileId) as { storage_path: string } | undefined;

  const chunkIds = db
    .prepare(`SELECT id FROM vault_chunks WHERE file_id = ?`)
    .all(fileId) as { id: number }[];
  const delFts = db.prepare(`DELETE FROM vault_fts WHERE rowid = ?`);

  const tx = db.transaction(() => {
    for (const c of chunkIds) delFts.run(c.id);
    db.prepare(`DELETE FROM vault_files WHERE id = ?`).run(fileId);
  });
  tx();

  if (row?.storage_path && fs.existsSync(row.storage_path)) {
    fs.rmSync(row.storage_path, { force: true });
  }
}

export function setSessionVaultLinks(sessionId: string, fileIds: string[]): string[] {
  const unique = Array.from(new Set(fileIds));
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM session_vault_links WHERE session_id = ?`).run(
      sessionId
    );
    const ins = db.prepare(
      `INSERT OR IGNORE INTO session_vault_links (session_id, file_id) VALUES (?, ?)`
    );
    for (const fid of unique) ins.run(sessionId, fid);
  });
  tx();

  return (
    db
      .prepare(`SELECT file_id FROM session_vault_links WHERE session_id = ?`)
      .all(sessionId) as { file_id: string }[]
  ).map((r) => r.file_id);
}

export function setProjectVaultLinks(projectId: string, fileIds: string[]): string[] {
  const unique = Array.from(new Set(fileIds));
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM project_vault_links WHERE project_id = ?`).run(
      projectId
    );
    const ins = db.prepare(
      `INSERT OR IGNORE INTO project_vault_links (project_id, file_id) VALUES (?, ?)`
    );
    for (const fid of unique) ins.run(projectId, fid);
  });
  tx();

  return (
    db
      .prepare(`SELECT file_id FROM project_vault_links WHERE project_id = ?`)
      .all(projectId) as { file_id: string }[]
  ).map((r) => r.file_id);
}

export function getCheckedVaultFilesForSession(sessionId: string): VaultFileRow[] {
  return db
    .prepare(
      `SELECT vf.*
       FROM session_vault_links svl
       JOIN vault_files vf ON vf.id = svl.file_id
       WHERE svl.session_id = ?
       ORDER BY vf.filename ASC`
    )
    .all(sessionId) as VaultFileRow[];
}

/**
 * Copies ONLY the checked Vault files into `./workspace/<sessionId>/_vault/`
 * so sandbox Python/Go scripts can read attached files cleanly without leaving the jail.
 */
export function syncCheckedVaultToWorkspace(
  sessionId: string,
  workspaceDir: string
): string[] {
  const vaultSubdir = path.join(workspaceDir, "_vault");
  if (fs.existsSync(vaultSubdir)) {
    fs.rmSync(vaultSubdir, { recursive: true, force: true });
  }

  const checked = getCheckedVaultFilesForSession(sessionId);
  if (checked.length === 0) return [];

  fs.mkdirSync(vaultSubdir, { recursive: true });
  const copiedNames: string[] = [];
  for (const f of checked) {
    if (fs.existsSync(f.storage_path)) {
      const dest = path.join(vaultSubdir, f.filename);
      fs.copyFileSync(f.storage_path, dest);
      copiedNames.push(`_vault/${f.filename}`);
    }
  }
  return copiedNames;
}

/**
 * Builds the strict prompt context for checked Vault files.
 * Unchecked files are NEVER mentioned or queried.
 */
export function buildStrictVaultPromptContext(sessionId: string): {
  promptBlock: string;
  hasChunkedFiles: boolean;
  checkedIds: string[];
} {
  const files = getCheckedVaultFilesForSession(sessionId);
  if (files.length === 0) {
    return { promptBlock: "", hasChunkedFiles: false, checkedIds: [] };
  }

  const smallFiles = files.filter((f) => !f.is_chunked);
  const largeFiles = files.filter((f) => Boolean(f.is_chunked));
  const parts: string[] = [];

  if (smallFiles.length > 0) {
    parts.push("### ATTACHED VAULT FILES (VERBATIM)");
    for (const f of smallFiles) {
      parts.push(
        `<vault_file id="${f.id}" name="${f.filename}">\n${f.raw_text}\n</vault_file>`
      );
    }
  }

  if (largeFiles.length > 0) {
    parts.push(
      "### ATTACHED LARGE VAULT FILES (USE `search_vault` OR `read_vault_chunk` TO INSPECT)"
    );
    for (const f of largeFiles) {
      parts.push(
        `- file_id="${f.id}" | name="${f.filename}" | chunks=${f.chunk_count} | preview="${f.summary}..."`
      );
    }
  }

  return {
    promptBlock: parts.join("\n\n"),
    hasChunkedFiles: largeFiles.length > 0,
    checkedIds: files.map((f) => f.id),
  };
}

/**
 * Strictly scoped hybrid search (FTS5 + Granite-R2 cosine) constrained to `allowedFileIds`.
 */
export async function searchCheckedVault(params: {
  allowedFileIds: string[];
  query: string;
  topK?: number;
}): Promise<
  {
    fileId: string;
    filename: string;
    chunkIndex: number;
    heading: string;
    score: number;
    content: string;
  }[]
> {
  if (params.allowedFileIds.length === 0) return [];

  const placeholders = params.allowedFileIds.map(() => "?").join(",");
  const scored = new Map<
    number,
    {
      fileId: string;
      filename: string;
      chunkIndex: number;
      heading: string;
      content: string;
      score: number;
    }
  >();

  // 1. Lexical FTS5 match strictly inside allowedFileIds
  const terms = params.query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 6);

  if (terms.length > 0) {
    try {
      const ftsRows = db
        .prepare(
          `SELECT vc.id, vc.file_id, vf.filename, vc.chunk_index, vc.heading, vc.content
           FROM vault_fts f
           JOIN vault_chunks vc ON vc.id = f.rowid
           JOIN vault_files vf ON vf.id = vc.file_id
           WHERE vc.file_id IN (${placeholders})
             AND vault_fts MATCH ?
           LIMIT 12`
        )
        .all(...params.allowedFileIds, terms.join(" OR ")) as {
        id: number;
        file_id: string;
        filename: string;
        chunk_index: number;
        heading: string;
        content: string;
      }[];

      for (const r of ftsRows) {
        scored.set(r.id, {
          fileId: r.file_id,
          filename: r.filename,
          chunkIndex: r.chunk_index,
          heading: r.heading,
          content: r.content,
          score: 0.45,
        });
      }
    } catch {
      // ignore malformed FTS syntax
    }
  }

  // 2. Semantic Granite-R2 cosine similarity strictly inside allowedFileIds
  const qVec = await embedText(params.query);
  if (qVec.length > 0) {
    const chunkRows = db
      .prepare(
        `SELECT vc.id, vc.file_id, vf.filename, vc.chunk_index, vc.heading, vc.content, vc.embedding_json
         FROM vault_chunks vc
         JOIN vault_files vf ON vf.id = vc.file_id
         WHERE vc.file_id IN (${placeholders})`
      )
      .all(...params.allowedFileIds) as {
      id: number;
      file_id: string;
      filename: string;
      chunk_index: number;
      heading: string;
      content: string;
      embedding_json: string;
    }[];

    for (const r of chunkRows) {
      const vec = JSON.parse(r.embedding_json || "[]") as number[];
      const sim = cosineSimilarity(qVec, vec);
      if (sim > 0.25) {
        const cur = scored.get(r.id);
        if (cur) {
          cur.score += sim;
        } else {
          scored.set(r.id, {
            fileId: r.file_id,
            filename: r.filename,
            chunkIndex: r.chunk_index,
            heading: r.heading,
            content: r.content,
            score: sim,
          });
        }
      }
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, params.topK || 5)
    .map((x) => ({ ...x, score: Number(x.score.toFixed(3)) }));
}

export function readCheckedVaultChunk(params: {
  allowedFileIds: string[];
  fileId: string;
  chunkIndex: number;
}): { filename: string; chunkIndex: number; heading: string; content: string } | null {
  if (!params.allowedFileIds.includes(params.fileId)) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT vf.filename, vc.chunk_index, vc.heading, vc.content
       FROM vault_chunks vc
       JOIN vault_files vf ON vf.id = vc.file_id
       WHERE vc.file_id = ? AND vc.chunk_index = ?`
    )
    .get(params.fileId, params.chunkIndex) as
    | { filename: string; chunk_index: number; heading: string; content: string }
    | undefined;

  if (!row) return null;
  return {
    filename: row.filename,
    chunkIndex: row.chunk_index,
    heading: row.heading,
    content: row.content,
  };
}

export const VAULT_SEARCH_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "search_vault",
    description:
      "Search across the user's attached large Vault files using hybrid lexical + semantic search.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Specific question or keywords to locate in the attached documents.",
        },
        top_k: {
          type: "number",
          description: "Number of passages to retrieve (default 5, max 10).",
        },
      },
      required: ["query"],
    },
  },
};

export const VAULT_READ_CHUNK_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "read_vault_chunk",
    description:
      "Read a specific sequential chunk index from an attached large Vault file.",
    parameters: {
      type: "object",
      properties: {
        file_id: { type: "string" },
        chunk_index: { type: "number" },
      },
      required: ["file_id", "chunk_index"],
    },
  },
};