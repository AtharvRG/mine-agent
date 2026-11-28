import crypto from "crypto";
import fs from "fs";
import http, { type IncomingMessage, type ServerResponse } from "http";
import path from "path";

// Load .env and .env.local before initializing DB/providers
function loadLocalEnvFiles() {
  const candidates = [".env", ".env.local"];
  for (const file of candidates) {
    const full = path.join(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (file === ".env.local" || !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnvFiles();
import {
  bootstrapPythonVenv,
  probeRuntimeEnvironment,
  revealInExplorer,
} from "./runtime";
import { browserOs } from "./browseros";
import {
  guessMimeType,
  listWorkspaceTree,
  resolveJailedPath,
  workspaceHasFiles,
} from "./sandbox";
import {
  deleteVaultFile,
  ingestVaultFile,
  listVaultFiles,
  setProjectVaultLinks,
  setSessionVaultLinks,
} from "./vault";
import {
  bootstrapDefaultsIfEmpty,
  db,
  DEFAULT_TOOL_DEFAULTS,
  getAppSetting,
  setAppSetting,
} from "./db";
import { runStreamingChatTurn, stopSessionStream } from "./chat-engine";
import { eventHub } from "./events";
import {
  clearEpisodicMemory,
  deleteMessageById,
  deleteSessionMessagesFts,
  getEpisodicMemoryRows,
  getSessionMessages,
  saveMessage,
  updateMessage,
} from "./memory";
import {
  activateProviderProfile,
  deleteProviderProfile,
  fetchRemoteModels,
  listProviderProfiles,
  normalizeBaseUrl,
  testProviderConnection,
  upsertProviderProfile,
} from "./provider-pool";
import {
  deletePlaybook,
  exportPlaybooksBundle,
  getRunById,
  importPlaybooksFromJson,
  listPlaybooks,
  listRunsForSession,
  matchPlaybookFromPrompt,
  resumePlaybookRun,
  startPlaybookRun,
  stopPlaybookRun,
  upsertPlaybook,
  verifyPlaybookWithAgent,
} from "./playbooks";
import type {
  PlaybookBlock,
  PlaybookInputField,
  ProjectDTO,
  SessionDTO,
  SessionToolDefaults,
} from "./types";

bootstrapDefaultsIfEmpty();

const PORT = Number(process.env.MINE_DAEMON_PORT || 3847);
const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

function setCors(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Filename"
  );
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJsonBody<T = Record<string, unknown>>(
  req: IncomingMessage
): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function serializeProjects(): ProjectDTO[] {
  const rows = db
    .prepare(`SELECT * FROM projects ORDER BY updated_at DESC`)
    .all() as {
    id: string;
    name: string;
    instructions: string;
    created_at: string;
    updated_at: string;
  }[];

  const linkStmt = db.prepare(
    `SELECT file_id FROM project_vault_links WHERE project_id = ?`
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    instructions: r.instructions,
    vaultFileIds: (linkStmt.all(r.id) as { file_id: string }[]).map(
      (x) => x.file_id
    ),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function serializeSessions(): SessionDTO[] {
  const rows = db
    .prepare(`SELECT * FROM sessions ORDER BY updated_at DESC`)
    .all() as {
    id: string;
    project_id: string | null;
    title: string;
    incognito: number;
    sandbox_offline: number;
    tool_defaults_json: string;
    created_at: string;
    updated_at: string;
  }[];

  const vaultStmt = db.prepare(
    `SELECT file_id FROM session_vault_links WHERE session_id = ?`
  );
  const runStmt = db.prepare(
    `SELECT status FROM playbook_runs WHERE session_id = ? AND status IN ('running', 'paused', 'queued_browser') ORDER BY updated_at DESC LIMIT 1`
  );

  return rows.map((r) => {
    let toolDefaults = DEFAULT_TOOL_DEFAULTS;
    try {
      toolDefaults = {
        ...DEFAULT_TOOL_DEFAULTS,
        ...(JSON.parse(r.tool_defaults_json || "{}") as Partial<SessionToolDefaults>),
      };
    } catch {
      // keep default
    }

    const activeRun = runStmt.get(r.id) as
      | { status: SessionDTO["activeRunStatus"] }
      | undefined;

    return {
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      incognito: Boolean(r.incognito),
      sandboxOffline: Boolean(r.sandbox_offline),
      toolDefaults,
      vaultFileIds: (vaultStmt.all(r.id) as { file_id: string }[]).map(
        (x) => x.file_id
      ),
      activeRunStatus: activeRun?.status ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

function getWorkspacePath(sessionId: string): string {
  return path.join(process.cwd(), "workspace", sessionId);
}

const server = http.createServer(async (req, res) => {
  setCors(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;
  const method = req.method || "GET";

  try {
    // ------------------------------------------------------------------------
    // HEALTH & GLOBAL SSE EVENTS
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "mine-agent-daemon",
        version: "1.0.0",
        browserOsMcpUrl: getAppSetting(
          "browseros_mcp_url",
          "http://127.0.0.1:9210/mcp"
        ),
      });
    }

    if (method === "GET" && pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(
        `data: ${JSON.stringify({ type: "daemon_ready", payload: {}, timestamp: new Date().toISOString() })}\n\n`
      );
      const unsubscribe = eventHub.subscribe(res);
      req.on("close", unsubscribe);
      return;
    }

    // ------------------------------------------------------------------------
    // PROVIDER PROFILES (Settings Popup)
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/providers") {
      const reveal = url.searchParams.get("reveal") === "1";
      return sendJson(res, 200, { profiles: listProviderProfiles(reveal) });
    }

    if (method === "POST" && pathname === "/providers") {
      const body = await readJsonBody<{
        id?: string;
        name: string;
        baseUrl: string;
        apiKeysCsv?: string;
        maxRpm?: number;
        useModelsEndpoint?: boolean;
        models?: unknown[];
        modelsCsv?: string;
        setActive?: boolean;
      }>(req);

      if (!body.name?.trim() || !body.baseUrl?.trim()) {
        return sendJson(res, 400, { error: "name and baseUrl are required" });
      }

      const profile = upsertProviderProfile({
        id: body.id,
        name: body.name,
        baseUrl: body.baseUrl,
        apiKeysCsv: body.apiKeysCsv,
        maxRpm: body.maxRpm,
        useModelsEndpoint: body.useModelsEndpoint,
        models: Array.isArray(body.models) ? (body.models as never) : undefined,
        modelsCsv: body.modelsCsv,
        setActive: body.setActive,
      });

      eventHub.emit("provider_updated", { profileId: profile.id });
      return sendJson(res, 200, {
        profile,
        preview: normalizeBaseUrl(profile.baseUrl),
        profiles: listProviderProfiles(false),
      });
    }

    if (method === "POST" && pathname === "/providers/test") {
      const body = await readJsonBody<{
        baseUrl: string;
        apiKey?: string;
        profileId?: string;
        testModel?: string;
      }>(req);
      if (!body.baseUrl?.trim()) {
        return sendJson(res, 400, { error: "baseUrl is required" });
      }
      const result = await testProviderConnection(body);
      return sendJson(res, 200, {
        ...result,
        preview: normalizeBaseUrl(body.baseUrl),
      });
    }

    if (method === "POST" && pathname === "/providers/models") {
      const body = await readJsonBody<{
        baseUrl: string;
        apiKey?: string;
        profileId?: string;
      }>(req);
      if (!body.baseUrl?.trim()) {
        return sendJson(res, 400, { error: "baseUrl is required" });
      }
      const result = await fetchRemoteModels(body);
      return sendJson(res, 200, result);
    }

    const activateMatch = pathname.match(/^\/providers\/([^/]+)\/activate$/);
    if (method === "POST" && activateMatch) {
      const profile = activateProviderProfile(activateMatch[1]);
      if (!profile) return sendJson(res, 404, { error: "Profile not found" });
      eventHub.emit("provider_updated", { profileId: profile.id });
      return sendJson(res, 200, {
        profile,
        profiles: listProviderProfiles(false),
      });
    }

    const providerIdMatch = pathname.match(/^\/providers\/([^/]+)$/);
    if (method === "DELETE" && providerIdMatch) {
      deleteProviderProfile(providerIdMatch[1]);
      eventHub.emit("provider_updated", {});
      return sendJson(res, 200, { profiles: listProviderProfiles(false) });
    }

    // ------------------------------------------------------------------------
    // PROJECTS (Folders)
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/projects") {
      return sendJson(res, 200, { projects: serializeProjects() });
    }

    if (method === "POST" && pathname === "/projects") {
      const body = await readJsonBody<{ name?: string; instructions?: string }>(
        req
      );
      if (!body.name?.trim()) {
        return sendJson(res, 400, { error: "Project name is required" });
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO projects (id, name, instructions, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      ).run(id, body.name.trim(), body.instructions?.trim() || "", now, now);

      eventHub.emit("project_updated", { projectId: id });
      return sendJson(res, 201, { id, projects: serializeProjects() });
    }

    const projectIdMatch = pathname.match(/^\/projects\/([^/]+)$/);
    if (projectIdMatch) {
      const projectId = projectIdMatch[1];
      if (method === "PATCH") {
        const body = await readJsonBody<{ name?: string; instructions?: string }>(
          req
        );
        const now = new Date().toISOString();
        if (body.name !== undefined) {
          db.prepare(
            `UPDATE projects SET name = ?, updated_at = ? WHERE id = ?`
          ).run(body.name.trim(), now, projectId);
        }
        if (body.instructions !== undefined) {
          db.prepare(
            `UPDATE projects SET instructions = ?, updated_at = ? WHERE id = ?`
          ).run(body.instructions, now, projectId);
        }
        eventHub.emit("project_updated", { projectId });
        return sendJson(res, 200, { projects: serializeProjects() });
      }

      if (method === "DELETE") {
        db.prepare(`DELETE FROM projects WHERE id = ?`).run(projectId);
        eventHub.emit("project_updated", { projectId });
        return sendJson(res, 200, {
          projects: serializeProjects(),
          sessions: serializeSessions(),
        });
      }
    }

    // ------------------------------------------------------------------------
    // SESSIONS (Persistent Chats)
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/sessions") {
      return sendJson(res, 200, { sessions: serializeSessions() });
    }

    if (method === "POST" && pathname === "/sessions") {
      const body = await readJsonBody<{
        projectId?: string | null;
        title?: string;
        incognito?: boolean;
      }>(req);

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const projectId = body.projectId || null;

      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO sessions (id, project_id, title, incognito, sandbox_offline, tool_defaults_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
        ).run(
          id,
          projectId,
          body.title?.trim() || "New Chat",
          body.incognito ? 1 : 0,
          JSON.stringify(DEFAULT_TOOL_DEFAULTS),
          now,
          now
        );

        // Inherit Project's pre-checked Vault files automatically
        if (projectId) {
          db.prepare(
            `INSERT OR IGNORE INTO session_vault_links (session_id, file_id)
             SELECT ?, file_id FROM project_vault_links WHERE project_id = ?`
          ).run(id, projectId);
        }
      });
      tx();

      eventHub.emit("session_updated", { sessionId: id });
      const created = serializeSessions().find((s) => s.id === id);
      return sendJson(res, 201, {
        session: created,
        sessions: serializeSessions(),
      });
    }

    const sessionMsgMatch = pathname.match(/^\/sessions\/([^/]+)\/messages$/);
    if (method === "GET" && sessionMsgMatch) {
      const messages = getSessionMessages(sessionMsgMatch[1]);
      return sendJson(res, 200, { messages });
    }

    const sessionIdMatch = pathname.match(/^\/sessions\/([^/]+)$/);
    if (sessionIdMatch) {
      const sessionId = sessionIdMatch[1];

      if (method === "PATCH") {
        const body = await readJsonBody<{
          title?: string;
          projectId?: string | null;
          incognito?: boolean;
          sandboxOffline?: boolean;
          toolDefaults?: Partial<SessionToolDefaults>;
        }>(req);
        const now = new Date().toISOString();

        if (body.title !== undefined) {
          db.prepare(
            `UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`
          ).run(body.title.trim() || "Untitled Chat", now, sessionId);
        }
        if (body.projectId !== undefined) {
          db.prepare(
            `UPDATE sessions SET project_id = ?, updated_at = ? WHERE id = ?`
          ).run(body.projectId, now, sessionId);
          db.prepare(
            `UPDATE messages SET project_id = ? WHERE session_id = ?`
          ).run(body.projectId, sessionId);
        }
        if (body.incognito !== undefined) {
          db.prepare(
            `UPDATE sessions SET incognito = ?, updated_at = ? WHERE id = ?`
          ).run(body.incognito ? 1 : 0, now, sessionId);
        }
        if (body.sandboxOffline !== undefined) {
          db.prepare(
            `UPDATE sessions SET sandbox_offline = ?, updated_at = ? WHERE id = ?`
          ).run(body.sandboxOffline ? 1 : 0, now, sessionId);
        }
        if (body.toolDefaults !== undefined) {
          const cur = db
            .prepare(`SELECT tool_defaults_json FROM sessions WHERE id = ?`)
            .get(sessionId) as { tool_defaults_json: string } | undefined;
          const merged = {
            ...DEFAULT_TOOL_DEFAULTS,
            ...(cur ? JSON.parse(cur.tool_defaults_json) : {}),
            ...body.toolDefaults,
          };
          db.prepare(
            `UPDATE sessions SET tool_defaults_json = ?, updated_at = ? WHERE id = ?`
          ).run(JSON.stringify(merged), now, sessionId);
        }

        eventHub.emit("session_updated", { sessionId });
        return sendJson(res, 200, { sessions: serializeSessions() });
      }

      if (method === "DELETE") {
        const purgeWorkspace = url.searchParams.get("purgeWorkspace") === "1";
        stopSessionStream(sessionId);
        deleteSessionMessagesFts(sessionId);
        db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);

        const wsDir = getWorkspacePath(sessionId);
        if (purgeWorkspace && fs.existsSync(wsDir)) {
          fs.rmSync(wsDir, { recursive: true, force: true });
        }

        eventHub.emit("session_deleted", { sessionId });
        return sendJson(res, 200, { sessions: serializeSessions() });
      }
    }

    // ------------------------------------------------------------------------
    // EPISODIC MEMORY LEDGER
    // ------------------------------------------------------------------------
    if (pathname === "/memory") {
      if (method === "GET") {
        const projectId = url.searchParams.get("projectId");
        const scope =
          projectId === "standalone"
            ? { projectId: null }
            : projectId
              ? { projectId }
              : { all: true };
        return sendJson(res, 200, { messages: getEpisodicMemoryRows(scope) });
      }

      if (method === "POST") {
        const body = await readJsonBody<{
          action?: "create" | "clear";
          sessionId?: string;
          projectId?: string | null;
          role?: "user" | "assistant";
          content?: string;
          createdAt?: string;
        }>(req);

        if (body.action === "clear") {
          clearEpisodicMemory();
          return sendJson(res, 200, { messages: [] });
        }

        if (!body.content?.trim()) {
          return sendJson(res, 400, { error: "Content is required" });
        }

        // Ensure a manual-memory session exists
        let targetSession = body.sessionId;
        if (!targetSession) {
          targetSession = "manual-memory";
          const exists = db
            .prepare(`SELECT id FROM sessions WHERE id = ?`)
            .get(targetSession);
          if (!exists) {
            const now = new Date().toISOString();
            db.prepare(
              `INSERT INTO sessions (id, project_id, title, incognito, sandbox_offline, tool_defaults_json, created_at, updated_at)
               VALUES (?, NULL, 'Manual Memory Entries', 0, 0, ?, ?, ?)`
            ).run(targetSession, JSON.stringify(DEFAULT_TOOL_DEFAULTS), now, now);
          }
        }

        await saveMessage({
          sessionId: targetSession,
          projectId: body.projectId ?? null,
          role: body.role || "user",
          content: body.content.trim(),
          inEpisodic: true,
          createdAt: body.createdAt
            ? new Date(body.createdAt).toISOString()
            : new Date().toISOString(),
        });

        return sendJson(res, 200, {
          messages: getEpisodicMemoryRows({ all: true }),
        });
      }

      if (method === "PUT") {
        const body = await readJsonBody<{
          id?: number;
          role?: "user" | "assistant";
          content?: string;
          createdAt?: string;
        }>(req);
        if (!body.id || !body.content?.trim()) {
          return sendJson(res, 400, { error: "id and content are required" });
        }
        await updateMessage({
          id: Number(body.id),
          role: body.role || "user",
          content: body.content.trim(),
          createdAt: body.createdAt
            ? new Date(body.createdAt).toISOString()
            : new Date().toISOString(),
        });
        return sendJson(res, 200, {
          messages: getEpisodicMemoryRows({ all: true }),
        });
      }

      if (method === "DELETE") {
        const id = url.searchParams.get("id");
        if (!id) return sendJson(res, 400, { error: "Missing id" });
        deleteMessageById(Number(id));
        return sendJson(res, 200, {
          messages: getEpisodicMemoryRows({ all: true }),
        });
      }
    }

    // ------------------------------------------------------------------------
    // STREAMING CHAT & EMERGENCY STOP
    // ------------------------------------------------------------------------
    if (method === "POST" && pathname === "/chat/stream") {
      const body = await readJsonBody<{
        sessionId: string;
        message: string;
        modelId?: string;
        profileId?: string;
        tools?: Partial<SessionToolDefaults>;
      }>(req);

      if (!body.sessionId || !body.message?.trim()) {
        return sendJson(res, 400, {
          error: "sessionId and message are required",
        });
      }

      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const emit = (event: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(JSON.stringify(event) + "\n");
        }
      };

      try {
        await runStreamingChatTurn({
          sessionId: body.sessionId,
          message: body.message,
          modelId: body.modelId || "",
          profileId: body.profileId,
          tools: {
            web: body.tools?.web ?? true,
            browser: body.tools?.browser ?? false,
            sandbox: body.tools?.sandbox ?? true,
            vault: body.tools?.vault ?? false,
          },
          emit,
        });
      } catch (err: unknown) {
        emit({
          type: "error",
          message:
            err instanceof Error ? err.message : "Unexpected chat error",
        });
      } finally {
        res.end();
      }
      return;
    }

    const stopMatch = pathname.match(/^\/chat\/([^/]+)\/stop$/);
    if (method === "POST" && stopMatch) {
      const stopped = stopSessionStream(stopMatch[1]);
      return sendJson(res, 200, { stopped });
    }

    // ------------------------------------------------------------------------
    // BROWSEROS NEO STREAMABLE HTTP MCP BRIDGE
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/browseros/status") {
      if (url.searchParams.get("probe") === "1") {
        await browserOs.ensureConnected();
      }
      return sendJson(res, 200, browserOs.getStatus());
    }

    if (method === "POST" && pathname === "/browseros/reconnect") {
      const status = await browserOs.reconnect();
      return sendJson(res, 200, status);
    }

    if (method === "POST" && pathname === "/browseros/launch") {
      const result = await browserOs.launchAndConnect();
      return sendJson(res, 200, result);
    }

    // ------------------------------------------------------------------------
    // SCRATCH-STYLE PLAYBOOKS & CHECKPOINTED RUNS
    // ------------------------------------------------------------------------
    if (pathname === "/playbooks") {
      if (method === "GET") {
        return sendJson(res, 200, { playbooks: listPlaybooks() });
      }
      if (method === "POST") {
        const body = await readJsonBody<{
          id?: string;
          slug: string;
          title: string;
          description?: string;
          blocks?: PlaybookBlock[];
          inputsSchema?: PlaybookInputField[];
        }>(req);
        if (!body.title?.trim() && !body.slug?.trim()) {
          return sendJson(res, 400, { error: "title or slug is required" });
        }
        const saved = upsertPlaybook({
          id: body.id,
          slug: body.slug || body.title,
          title: body.title || body.slug,
          description: body.description,
          blocks: Array.isArray(body.blocks) ? body.blocks : [],
          inputsSchema: Array.isArray(body.inputsSchema)
            ? body.inputsSchema
            : [],
        });
        return sendJson(res, 200, {
          playbook: saved,
          playbooks: listPlaybooks(),
        });
      }
    }

    if (method === "POST" && pathname === "/playbooks/verify") {
      const body = await readJsonBody<{
        slug: string;
        title: string;
        inputsSchema?: PlaybookInputField[];
        blocks?: PlaybookBlock[];
        modelId?: string;
        profileId?: string;
      }>(req);
      const result = await verifyPlaybookWithAgent({
        slug: body.slug || "loop",
        title: body.title || "Untitled",
        inputsSchema: Array.isArray(body.inputsSchema) ? body.inputsSchema : [],
        blocks: Array.isArray(body.blocks) ? body.blocks : [],
        modelId: body.modelId,
        profileId: body.profileId,
      });
      return sendJson(res, 200, result);
    }

    if (method === "POST" && pathname === "/playbooks/match") {
      const body = await readJsonBody<{ prompt?: string }>(req);
      const matched = matchPlaybookFromPrompt(body.prompt || "");
      return sendJson(res, 200, { playbook: matched });
    }

    if (method === "GET" && pathname === "/playbooks/export") {
      const id = url.searchParams.get("id") || undefined;
      const bundle = exportPlaybooksBundle(id);
      const filename =
        id && bundle.playbooks[0]
          ? `${bundle.playbooks[0].slug}.mine-playbook.json`
          : "mine-playbooks-bundle.json";
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      });
      res.end(JSON.stringify(bundle, null, 2));
      return;
    }

    if (method === "POST" && pathname === "/playbooks/import") {
      const body = await readJsonBody<{
        payload: unknown;
        mode?: "rename" | "overwrite";
      }>(req);
      const result = importPlaybooksFromJson(
        body.payload,
        body.mode === "overwrite" ? "overwrite" : "rename"
      );
      return sendJson(res, 200, {
        ...result,
        playbooks: listPlaybooks(),
      });
    }

    const pbIdMatch = pathname.match(/^\/playbooks\/([^/]+)$/);
    if (method === "DELETE" && pbIdMatch) {
      deletePlaybook(pbIdMatch[1]);
      return sendJson(res, 200, { playbooks: listPlaybooks() });
    }

    const sessionRunsMatch = pathname.match(/^\/sessions\/([^/]+)\/runs$/);
    if (method === "GET" && sessionRunsMatch) {
      return sendJson(res, 200, {
        runs: listRunsForSession(sessionRunsMatch[1]),
      });
    }

    if (method === "POST" && pathname === "/runs/start") {
      const body = await readJsonBody<{
        playbookId: string;
        sessionId: string;
        inputs?: Record<string, string>;
        modelId?: string;
        profileId?: string;
        useBrowser?: boolean;
        useSandbox?: boolean;
        useVault?: boolean;
      }>(req);
      if (!body.playbookId || !body.sessionId) {
        return sendJson(res, 400, {
          error: "playbookId and sessionId are required",
        });
      }
      const run = startPlaybookRun({
        playbookId: body.playbookId,
        sessionId: body.sessionId,
        inputs: body.inputs || {},
        modelId: body.modelId,
        profileId: body.profileId,
        useBrowser: body.useBrowser,
        useSandbox: body.useSandbox,
        useVault: body.useVault,
      });
      return sendJson(res, 201, { run });
    }

    const runResumeMatch = pathname.match(/^\/runs\/([^/]+)\/resume$/);
    if (method === "POST" && runResumeMatch) {
      const body = await readJsonBody<{
        approved?: boolean;
        selectedRowIndices?: number[];
        note?: string;
      }>(req);
      const run = resumePlaybookRun(runResumeMatch[1], {
        approved: body.approved !== false,
        selectedRowIndices: body.selectedRowIndices,
        note: body.note,
      });
      return sendJson(res, 200, { run });
    }

    const runStopMatch = pathname.match(/^\/runs\/([^/]+)\/stop$/);
    if (method === "POST" && runStopMatch) {
      const run = stopPlaybookRun(runStopMatch[1]);
      return sendJson(res, 200, { run });
    }

    const runGetMatch = pathname.match(/^\/runs\/([^/]+)$/);
    if (method === "GET" && runGetMatch) {
      const run = getRunById(runGetMatch[1]);
      if (!run) return sendJson(res, 404, { error: "Run not found" });
      return sendJson(res, 200, { run });
    }

    // ------------------------------------------------------------------------
    // APP SETTINGS (BrowserOS endpoint / executable path)
    // ------------------------------------------------------------------------
    if (pathname === "/settings") {
      if (method === "GET") {
        return sendJson(res, 200, {
          browserosMcpUrl: getAppSetting(
            "browseros_mcp_url",
            "http://127.0.0.1:9210/mcp"
          ),
          browserosExePath: getAppSetting("browseros_exe_path", ""),
        });
      }
      if (method === "PATCH") {
        const body = await readJsonBody<{
          browserosMcpUrl?: string;
          browserosExePath?: string;
        }>(req);
        if (body.browserosMcpUrl !== undefined) {
          setAppSetting("browseros_mcp_url", body.browserosMcpUrl.trim());
          void browserOs.reconnect();
        }
        if (body.browserosExePath !== undefined) {
          setAppSetting("browseros_exe_path", body.browserosExePath.trim());
        }
        return sendJson(res, 200, {
          browserosMcpUrl: getAppSetting("browseros_mcp_url"),
          browserosExePath: getAppSetting("browseros_exe_path"),
        });
      }
    }

    // ------------------------------------------------------------------------
    // RUNTIME PROBE & PYTHON VENV BOOTSTRAP (Windows 11)
    // ------------------------------------------------------------------------
    if (method === "GET" && pathname === "/runtime/probe") {
      const probe = await probeRuntimeEnvironment();
      return sendJson(res, 200, probe);
    }

    if (method === "POST" && pathname === "/runtime/bootstrap-venv") {
      const result = await bootstrapPythonVenv();
      const probe = await probeRuntimeEnvironment();
      return sendJson(res, 200, { ...result, probe });
    }

    // ------------------------------------------------------------------------
    // STRICT PERSONAL CONTEXT VAULT
    // ------------------------------------------------------------------------
    if (pathname === "/vault/files") {
      if (method === "GET") {
        return sendJson(res, 200, { files: listVaultFiles() });
      }
      if (method === "POST") {
        const rawFilename = String(req.headers["x-filename"] || "document.txt");
        const filename = decodeURIComponent(rawFilename);
        const mimeType = String(req.headers["content-type"] || "text/plain");
        const chunks: Buffer[] = [];
        for await (const c of req) {
          chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        }
        const buffer = Buffer.concat(chunks);
        if (buffer.length === 0) {
          return sendJson(res, 400, { error: "Empty file upload" });
        }
        const file = await ingestVaultFile({ filename, mimeType, buffer });
        return sendJson(res, 201, { file, files: listVaultFiles() });
      }
    }

    const vaultFileMatch = pathname.match(/^\/vault\/files\/([^/]+)$/);
    if (method === "DELETE" && vaultFileMatch) {
      deleteVaultFile(vaultFileMatch[1]);
      return sendJson(res, 200, {
        files: listVaultFiles(),
        sessions: serializeSessions(),
        projects: serializeProjects(),
      });
    }

    const sessionVaultMatch = pathname.match(/^\/sessions\/([^/]+)\/vault$/);
    if (method === "PUT" && sessionVaultMatch) {
      const body = await readJsonBody<{ fileIds?: string[] }>(req);
      const linked = setSessionVaultLinks(
        sessionVaultMatch[1],
        Array.isArray(body.fileIds) ? body.fileIds : []
      );
      eventHub.emit("session_updated", { sessionId: sessionVaultMatch[1] });
      return sendJson(res, 200, {
        fileIds: linked,
        sessions: serializeSessions(),
      });
    }

    const projectVaultMatch = pathname.match(/^\/projects\/([^/]+)\/vault$/);
    if (method === "PUT" && projectVaultMatch) {
      const body = await readJsonBody<{ fileIds?: string[] }>(req);
      const linked = setProjectVaultLinks(
        projectVaultMatch[1],
        Array.isArray(body.fileIds) ? body.fileIds : []
      );
      eventHub.emit("project_updated", { projectId: projectVaultMatch[1] });
      return sendJson(res, 200, {
        fileIds: linked,
        projects: serializeProjects(),
      });
    }

    // ------------------------------------------------------------------------
    // WORKSPACE FILE TREE, ARTIFACT SERVING & EXPLORER REVEAL
    // ------------------------------------------------------------------------
    const wsTreeMatch = pathname.match(/^\/workspace\/([^/]+)\/tree$/);
    if (method === "GET" && wsTreeMatch) {
      const sid = decodeURIComponent(wsTreeMatch[1]);
      return sendJson(res, 200, {
        hasFiles: workspaceHasFiles(sid),
        tree: listWorkspaceTree(sid),
      });
    }

    const revealMatch = pathname.match(/^\/artifacts\/([^/]+)\/reveal$/);
    if (method === "POST" && revealMatch) {
      const sid = decodeURIComponent(revealMatch[1]);
      const body = await readJsonBody<{ relativePath?: string }>(req);
      const abs = resolveJailedPath(sid, body.relativePath || "");
      revealInExplorer(abs);
      return sendJson(res, 200, { ok: true });
    }

    const artifactServeMatch = pathname.match(/^\/artifacts\/([^/]+)\/(.+)$/);
    if (method === "GET" && artifactServeMatch) {
      const sid = decodeURIComponent(artifactServeMatch[1]);
      const relPath = artifactServeMatch[2]
        .split("/")
        .map(decodeURIComponent)
        .join("/");
      const abs = resolveJailedPath(sid, relPath);
      if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        return sendJson(res, 404, { error: "Artifact not found" });
      }
      const mime = guessMimeType(abs);
      const download = url.searchParams.get("download") === "1";
      res.writeHead(200, {
        "Content-Type": mime,
        "Content-Disposition": download
          ? `attachment; filename="${path.basename(abs)}"`
          : `inline; filename="${path.basename(abs)}"`,
      });
      fs.createReadStream(abs).pipe(res);
      return;
    }

    sendJson(res, 404, { error: `Unknown route: ${method} ${pathname}` });
  } catch (err: unknown) {
    console.error("[mine-daemon] Request error:", err);
    if (!res.headersSent) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Internal daemon error",
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

let browserOsPollTimer: ReturnType<typeof setInterval> | null = null;

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mine-daemon] Listening on http://127.0.0.1:${PORT}`);
  void browserOs.ensureConnected();
  browserOsPollTimer = setInterval(() => {
    if (!browserOs.getStatus().connected) {
      void browserOs.ensureConnected();
    }
  }, 5_000);
});

function shutdown() {
  console.log("\n[mine-daemon] Closing SQLite WAL and shutting down...");
  if (browserOsPollTimer) {
    clearInterval(browserOsPollTimer);
    browserOsPollTimer = null;
  }
  void browserOs.disconnect();
  server.close();
  db.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);