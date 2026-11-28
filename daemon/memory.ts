import * as chrono from "chrono-node";
import { db } from "./db";
import { embedText, cosineSimilarity } from "./embedder";
import type {
  AgentStepSegmentDTO,
  ArtifactRef,
  StoredMessage,
  StoredSource,
} from "./types";

export interface ConsolidationResult {
  action: "inserted" | "consolidated";
  userRowId: number;
  assistantRowId: number;
  similarityScore?: number;
}

export async function saveMessage(params: {
  sessionId: string;
  projectId: string | null;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  sources?: StoredSource[];
  artifacts?: ArtifactRef[];
  segments?: AgentStepSegmentDTO[];
  inEpisodic?: boolean;
  createdAt?: string;
}): Promise<StoredMessage> {
  const createdAt = params.createdAt || new Date().toISOString();
  const inEpisodic = params.inEpisodic !== false ? 1 : 0;
  const embedding = inEpisodic ? await embedText(params.content) : [];

  const info = db
    .prepare(
      `INSERT INTO messages
        (session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, embedding_json, in_episodic, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.sessionId,
      params.projectId,
      params.role,
      params.content,
      params.reasoning || "",
      JSON.stringify(params.sources || []),
      JSON.stringify(params.artifacts || []),
      JSON.stringify(params.segments || []),
      JSON.stringify(embedding),
      inEpisodic,
      createdAt
    );

  const rowId = Number(info.lastInsertRowid);
  if (inEpisodic) {
    db.prepare(`INSERT INTO messages_fts(rowid, content) VALUES (?, ?)`).run(
      rowId,
      params.content
    );
  }

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(
    createdAt,
    params.sessionId
  );

  return {
    id: rowId,
    session_id: params.sessionId,
    project_id: params.projectId,
    role: params.role,
    content: params.content,
    reasoning: params.reasoning || "",
    sources_json: JSON.stringify(params.sources || []),
    artifacts_json: JSON.stringify(params.artifacts || []),
    segments_json: JSON.stringify(params.segments || []),
    created_at: createdAt,
  };
}

export async function updateMessage(params: {
  id: number;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}): Promise<void> {
  const embedding = await embedText(params.content);

  db.prepare(
    `UPDATE messages
     SET role = ?, content = ?, embedding_json = ?, created_at = ?
     WHERE id = ?`
  ).run(
    params.role,
    params.content,
    JSON.stringify(embedding),
    params.createdAt,
    params.id
  );

  db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`).run(params.id);
  db.prepare(`INSERT INTO messages_fts(rowid, content) VALUES (?, ?)`).run(
    params.id,
    params.content
  );
}

export function deleteMessageById(id: number): void {
  db.prepare(`DELETE FROM messages WHERE id = ?`).run(id);
  db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`).run(id);
}

export function deleteSessionMessagesFts(sessionId: string): void {
  const ids = db
    .prepare(`SELECT id FROM messages WHERE session_id = ?`)
    .all(sessionId) as { id: number }[];
  const delFts = db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`);
  const tx = db.transaction((rows: { id: number }[]) => {
    for (const r of rows) delFts.run(r.id);
  });
  tx(ids);
}

/**
 * Loads recent turns for the active chat thread within an approximate character budget
 * (~4 chars/token) so multi-turn conversations maintain continuity without blowing context.
 */
export function getSessionConversationWindow(
  sessionId: string,
  maxChars = 48_000
): StoredMessage[] {
  const rows = db
    .prepare(
      `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, created_at
       FROM messages
       WHERE session_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 60`
    )
    .all(sessionId) as StoredMessage[];

  const selected: StoredMessage[] = [];
  let charCount = 0;

  for (const row of rows) {
    if (charCount + row.content.length > maxChars && selected.length >= 2) {
      break;
    }
    selected.push(row);
    charCount += row.content.length;
  }

  return selected.reverse();
}

export function getSessionMessages(sessionId: string, limit = 200): StoredMessage[] {
  return db
    .prepare(
      `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, created_at
       FROM messages
       WHERE session_id = ?
       ORDER BY created_at ASC, id ASC
       LIMIT ?`
    )
    .all(sessionId, limit) as StoredMessage[];
}

export function getEpisodicMemoryRows(
  scope: { projectId?: string | null; all?: boolean } = { all: true },
  limit = 200
): StoredMessage[] {
  if (scope.all) {
    return db
      .prepare(
        `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, created_at
         FROM messages
         WHERE in_episodic = 1
         ORDER BY created_at ASC, id ASC
         LIMIT ?`
      )
      .all(limit) as StoredMessage[];
  }

  if (scope.projectId) {
    return db
      .prepare(
        `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, created_at
         FROM messages
         WHERE in_episodic = 1 AND project_id = ?
         ORDER BY created_at ASC, id ASC
         LIMIT ?`
      )
      .all(scope.projectId, limit) as StoredMessage[];
  }

  return db
    .prepare(
      `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, segments_json, created_at
       FROM messages
       WHERE in_episodic = 1 AND project_id IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT ?`
    )
    .all(limit) as StoredMessage[];
}

export function clearEpisodicMemory(): void {
  db.exec(`UPDATE messages SET in_episodic = 0, embedding_json = '[]'; DELETE FROM messages_fts;`);
}

function computeTokenOverlap(a: string, b: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  return intersection / Math.min(setA.size, setB.size);
}

/**
 * Persists the turn to the active session. If `promoteToEpisodic` is true, indexes it
 * into FTS5 + Granite-R2 and deduplicates near-identical same-day episodic entries.
 */
export async function saveAndIndexTurn(params: {
  sessionId: string;
  projectId: string | null;
  userContent: string;
  assistantContent: string;
  reasoning?: string;
  sources?: StoredSource[];
  artifacts?: ArtifactRef[];
  segments?: AgentStepSegmentDTO[];
  promoteToEpisodic: boolean;
  createdAt?: string;
}): Promise<ConsolidationResult> {
  const createdAt = params.createdAt || new Date().toISOString();
  const replyAt = new Date(new Date(createdAt).getTime() + 1000).toISOString();

  // Always save the actual thread turns so chat history is persistent
  if (!params.promoteToEpisodic) {
    const u = await saveMessage({
      sessionId: params.sessionId,
      projectId: params.projectId,
      role: "user",
      content: params.userContent,
      inEpisodic: false,
      createdAt,
    });
    const a = await saveMessage({
      sessionId: params.sessionId,
      projectId: params.projectId,
      role: "assistant",
      content: params.assistantContent,
      reasoning: params.reasoning,
      sources: params.sources,
      artifacts: params.artifacts,
      segments: params.segments,
      inEpisodic: false,
      createdAt: replyAt,
    });
    return { action: "inserted", userRowId: u.id, assistantRowId: a.id };
  }

  const targetDay = createdAt.split("T")[0];
  const userVec = await embedText(params.userContent);

  const scopeSql = params.projectId
    ? `project_id = ?`
    : `project_id IS NULL`;
  const scopeParams = params.projectId ? [params.projectId] : [];

  const existingUsers = db
    .prepare(
      `SELECT id, session_id, project_id, role, content, embedding_json, created_at
       FROM messages
       WHERE role = 'user' AND in_episodic = 1 AND session_id = ? AND ${scopeSql}
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .all(params.sessionId, ...scopeParams) as (StoredMessage & {
    embedding_json: string;
  })[];

  let bestMatch: { id: number; score: number } | null = null;

  for (const cand of existingUsers) {
    if (cand.created_at.split("T")[0] !== targetDay) continue;
    const candVec = JSON.parse(cand.embedding_json || "[]") as number[];
    const cosSim =
      userVec.length && candVec.length ? cosineSimilarity(userVec, candVec) : 0;
    const overlap = computeTokenOverlap(params.userContent, cand.content);
    const combined = Math.max(cosSim, cosSim * 0.7 + overlap * 0.3);

    if (combined >= 0.85 && (!bestMatch || combined > bestMatch.score)) {
      bestMatch = { id: cand.id, score: combined };
    }
  }

  // Demote the superseded duplicate from episodic recall while preserving chat history
  if (bestMatch) {
    db.prepare(`UPDATE messages SET in_episodic = 0 WHERE id = ?`).run(
      bestMatch.id
    );
    db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`).run(bestMatch.id);
    const paired = db
      .prepare(
        `SELECT id FROM messages WHERE session_id = ? AND id > ? AND role = 'assistant' ORDER BY id ASC LIMIT 1`
      )
      .get(params.sessionId, bestMatch.id) as { id: number } | undefined;
    if (paired) {
      db.prepare(`UPDATE messages SET in_episodic = 0 WHERE id = ?`).run(
        paired.id
      );
      db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`).run(paired.id);
    }
  }

  const savedUser = await saveMessage({
    sessionId: params.sessionId,
    projectId: params.projectId,
    role: "user",
    content: params.userContent,
    inEpisodic: true,
    createdAt,
  });

  const savedAssistant = await saveMessage({
    sessionId: params.sessionId,
    projectId: params.projectId,
    role: "assistant",
    content: params.assistantContent,
    reasoning: params.reasoning,
    sources: params.sources,
    artifacts: params.artifacts,
    segments: params.segments,
    inEpisodic: true,
    createdAt: replyAt,
  });

  if (bestMatch) {
    return {
      action: "consolidated",
      userRowId: savedUser.id,
      assistantRowId: savedAssistant.id,
      similarityScore: Number((bestMatch.score * 100).toFixed(1)),
    };
  }

  return {
    action: "inserted",
    userRowId: savedUser.id,
    assistantRowId: savedAssistant.id,
  };
}

/**
 * 3-Layer Scoped Hybrid Episodic Recall (excluding turns already loaded in current session window):
 * - Project session: searches all sessions inside `projectId`
 * - Standalone session: searches non-incognito standalone sessions (`project_id IS NULL`)
 * - Incognito session: returns empty immediately
 */
export async function retrieveScopedEpisodicMemory(params: {
  query: string;
  currentSessionId: string;
  projectId: string | null;
  incognito: boolean;
  referenceNow?: Date;
}): Promise<{ memories: StoredMessage[]; telemetry: string[] }> {
  if (params.incognito) {
    return { memories: [], telemetry: ["Incognito mode: episodic recall disabled"] };
  }

  const now = params.referenceNow || new Date();
  const telemetry: string[] = [];
  const scoredMap = new Map<
    number,
    { msg: StoredMessage; score: number; reasons: Set<string> }
  >();

  const scopeClause = params.projectId
    ? `m.project_id = ?`
    : `m.project_id IS NULL`;
  const scopeBindings = params.projectId ? [params.projectId] : [];

  const addCandidate = (msg: StoredMessage, score: number, reason: string) => {
    const existing = scoredMap.get(msg.id);
    if (existing) {
      existing.score += score;
      existing.reasons.add(reason);
    } else {
      scoredMap.set(msg.id, { msg, score, reasons: new Set([reason]) });
    }
  };

  // LAYER 1: Temporal Date Extraction (chrono-node)
  const parsedDates = chrono.parse(params.query, now, { forwardDate: false });
  for (const parsed of parsedDates) {
    const targetDate = parsed.start.date();
    const dayStart = new Date(targetDate);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(targetDate);
    dayEnd.setHours(23, 59, 59, 999);

    const dateLabel = dayStart.toISOString().split("T")[0];
    telemetry.push(`Temporal match: "${parsed.text}" -> ${dateLabel}`);

    const rows = db
      .prepare(
        `SELECT m.id, m.session_id, m.project_id, m.role, m.content, m.reasoning, m.sources_json, m.artifacts_json, m.created_at
         FROM messages m
         JOIN sessions s ON s.id = m.session_id
         WHERE m.in_episodic = 1
           AND s.incognito = 0
           AND m.session_id != ?
           AND ${scopeClause}
           AND m.created_at BETWEEN ? AND ?
         ORDER BY m.created_at ASC`
      )
      .all(
        params.currentSessionId,
        ...scopeBindings,
        dayStart.toISOString(),
        dayEnd.toISOString()
      ) as StoredMessage[];

    for (const r of rows) {
      addCandidate(r, 10.0, `Date Match (${dateLabel})`);
    }
  }

  // LAYER 2: SQLite FTS5 BM25 Keyword Match
  const stopWords = new Set([
    "what", "did", "ask", "you", "the", "and", "for", "has", "any", "them",
    "changed", "since", "then", "today", "still", "correct", "answer", "last",
    "about", "our", "from", "with", "have", "that", "this", "can", "please",
  ]);

  const keywords = params.query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));

  if (keywords.length > 0) {
    const ftsQuery = keywords.slice(0, 6).join(" OR ");
    try {
      const ftsRows = db
        .prepare(
          `SELECT m.id, m.session_id, m.project_id, m.role, m.content, m.reasoning, m.sources_json, m.artifacts_json, m.created_at
           FROM messages_fts f
           JOIN messages m ON f.rowid = m.id
           JOIN sessions s ON s.id = m.session_id
           WHERE m.in_episodic = 1
             AND s.incognito = 0
             AND m.session_id != ?
             AND ${scopeClause}
             AND messages_fts MATCH ?
           LIMIT 12`
        )
        .all(params.currentSessionId, ...scopeBindings, ftsQuery) as StoredMessage[];

      if (ftsRows.length > 0) {
        telemetry.push(`FTS5 match: [${keywords.slice(0, 4).join(", ")}]`);
      }
      for (const r of ftsRows) {
        addCandidate(r, 4.0, "Keyword Match");
      }
    } catch {
      // Ignore malformed FTS syntax
    }
  }

  // LAYER 3: Local IBM Granite-R2 ONNX Vector Similarity
  const queryVec = await embedText(params.query);
  if (queryVec.length > 0) {
    const candidates = db
      .prepare(
        `SELECT m.id, m.session_id, m.project_id, m.role, m.content, m.reasoning, m.sources_json, m.artifacts_json, m.embedding_json, m.created_at
         FROM messages m
         JOIN sessions s ON s.id = m.session_id
         WHERE m.in_episodic = 1
           AND s.incognito = 0
           AND m.session_id != ?
           AND ${scopeClause}
         ORDER BY m.created_at DESC
         LIMIT 250`
      )
      .all(params.currentSessionId, ...scopeBindings) as (StoredMessage & {
      embedding_json: string;
    })[];

    const vecScored = candidates
      .map((row) => {
        const vec = JSON.parse(row.embedding_json || "[]") as number[];
        return { row, sim: cosineSimilarity(queryVec, vec) };
      })
      .filter((item) => item.sim > 0.42)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 6);

    if (vecScored.length > 0) {
      telemetry.push(
        `Granite-R2 vector recall: top cosine=${vecScored[0].sim.toFixed(2)}`
      );
    }

    for (const item of vecScored) {
      addCandidate(
        item.row,
        item.sim * 5.0,
        `Vector Sim (${item.sim.toFixed(2)})`
      );
      const paired = db
        .prepare(
          `SELECT id, session_id, project_id, role, content, reasoning, sources_json, artifacts_json, created_at
           FROM messages
           WHERE id = ? AND session_id = ?`
        )
        .get(item.row.id + 1, item.row.session_id) as StoredMessage | undefined;
      if (paired) {
        addCandidate(paired, item.sim * 4.5, "Paired Turn");
      }
    }
  }

  const ranked = Array.from(scoredMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .sort((a, b) => a.msg.created_at.localeCompare(b.msg.created_at))
    .map((entry) => ({
      ...entry.msg,
      matchReason: Array.from(entry.reasons).join(" + "),
    }));

  return { memories: ranked, telemetry };
}