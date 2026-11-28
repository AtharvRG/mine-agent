export const DAEMON_URL =
  process.env.NEXT_PUBLIC_DAEMON_URL || "http://127.0.0.1:3847";

export interface ModelEntry {
  id: string;
  visionImg: boolean;
  visionVid: boolean;
  pinned?: boolean;
  isUtility?: boolean;
}

export interface ProviderProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKeysMasked: string[];
  apiKeyCount: number;
  apiKeysRaw?: string[];
  maxRpm: number;
  effectiveRpm: number;
  useModelsEndpoint: boolean;
  models: ModelEntry[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  instructions: string;
  vaultFileIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionToolDefaults {
  web: boolean;
  browser: boolean;
  sandbox: boolean;
  vault: boolean;
}

export type RunStatus =
  | "running"
  | "paused"
  | "queued_browser"
  | "done"
  | "failed"
  | "cancelled";

export interface SessionItem {
  id: string;
  projectId: string | null;
  title: string;
  incognito: boolean;
  sandboxOffline: boolean;
  toolDefaults: SessionToolDefaults;
  vaultFileIds: string[];
  activeRunStatus: RunStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessageRow {
  id: number;
  session_id: string;
  project_id: string | null;
  role: "user" | "assistant";
  content: string;
  reasoning: string;
  sources_json: string;
  artifacts_json: string;
  segments_json?: string;
  created_at: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  totalTokens: number;
}

export interface DaemonHealth {
  ok: boolean;
  service: string;
  version: string;
  browserOsMcpUrl: string;
}

export interface AppSettings {
  browserosMcpUrl: string;
  browserosExePath: string;
}

export interface ArtifactRef {
  id: string;
  filename: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface VaultFileItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isChunked: boolean;
  chunkCount: number;
  summary: string;
  createdAt: string;
}

export interface RuntimeToolStatus {
  name: string;
  command: string;
  available: boolean;
  version: string;
  installHint: string;
}

export interface RuntimeProbe {
  platform: string;
  venvReady: boolean;
  venvPythonPath: string;
  pymupdfReady: boolean;
  tools: RuntimeToolStatus[];
}

export interface WorkspaceNode {
  name: string;
  relativePath: string;
  type: "file" | "folder";
  sizeBytes?: number;
  mimeType?: string;
  url?: string;
  children?: WorkspaceNode[];
}

export interface BrowserOsStatus {
  connected: boolean;
  mcpUrl: string;
  toolCount: number;
  toolNames: string[];
  activeOwner: { id: string; label: string } | null;
  queuedOwners: { id: string; label: string }[];
  resolvedExePath: string | null;
  lastError: string | null;
}

export type PlaybookBlockType =
  | "action"
  | "for_each"
  | "while"
  | "if"
  | "elif"
  | "else"
  | "try"
  | "pace"
  | "append_table"
  | "confirm"
  | "handoff"
  | "continue"
  | "break"
  | "emit";

export type OnErrorPolicy = "skip" | "pause" | "stop" | "retry";

export interface PlaybookBlock {
  id: string;
  type: PlaybookBlockType;
  instruction?: string;
  condition?: string;
  itemVar?: string;
  sourceVar?: string;
  maxIterations?: number;
  saveAs?: string;
  tableName?: string;
  columnsCsv?: string;
  dedupeBy?: string;
  seconds?: number;
  retryCount?: number;
  onError?: OnErrorPolicy;
  emitTablesCsv?: string;
  exportCsv?: boolean;
  children?: PlaybookBlock[];
}

export interface PlaybookInputField {
  key: string;
  label: string;
  defaultValue: string;
}

export interface PlaybookItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  blocks: PlaybookBlock[];
  inputsSchema: PlaybookInputField[];
  createdAt: string;
  updatedAt: string;
}

export interface PausePromptState {
  kind: "confirm" | "handoff" | "error";
  blockId: string;
  message: string;
  tableName?: string;
  rows?: Record<string, unknown>[];
  allTables?: Record<string, Record<string, unknown>[]>;
  stepSummaries?: { key: string; summary: string }[];
  recentLogs?: string[];
}

export interface PlaybookRunItem {
  id: string;
  playbookId: string;
  playbookSlug: string;
  playbookTitle: string;
  sessionId: string;
  status: RunStatus;
  cursor: {
    currentBlockId?: string;
    currentStepLabel?: string;
    completedSteps: number;
    iteration?: number;
    totalIterations?: number;
    logs: string[];
  };
  inputs: Record<string, string>;
  vars: Record<string, unknown>;
  tables: Record<string, Record<string, unknown>[]>;
  dedupeCount: number;
  pausePrompt: PausePromptState | null;
  errorText: string | null;
  createdAt: string;
  updatedAt: string;
}

export function normalizeEndpointPreview(rawUrl: string): {
  baseUrl: string;
  chatUrl: string;
  modelsUrl: string;
} {
  let cleaned = rawUrl.trim().replace(/\/+$/, "");
  cleaned = cleaned.replace(/\/chat\/completions$/i, "").replace(/\/+$/, "");
  if (!cleaned) {
    return { baseUrl: "", chatUrl: "", modelsUrl: "" };
  }
  return {
    baseUrl: cleaned,
    chatUrl: `${cleaned}/chat/completions`,
    modelsUrl: `${cleaned}/models`,
  };
}

async function reqJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${DAEMON_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error || `Daemon HTTP ${res.status}`
    );
  }
  return data as T;
}

export const daemonApi = {
  health: () => reqJson<DaemonHealth>("/health"),

  // Settings
  getSettings: () => reqJson<AppSettings>("/settings"),
  patchSettings: (payload: Partial<AppSettings>) =>
    reqJson<AppSettings>("/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  // Providers
  listProviders: (reveal = false) =>
    reqJson<{ profiles: ProviderProfile[] }>(
      `/providers${reveal ? "?reveal=1" : ""}`
    ),
  saveProvider: (payload: {
    id?: string;
    name: string;
    baseUrl: string;
    apiKeysCsv?: string;
    maxRpm?: number;
    useModelsEndpoint?: boolean;
    models?: ModelEntry[];
    modelsCsv?: string;
    setActive?: boolean;
  }) =>
    reqJson<{ profile: ProviderProfile; profiles: ProviderProfile[] }>(
      "/providers",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  activateProvider: (id: string) =>
    reqJson<{ profile: ProviderProfile; profiles: ProviderProfile[] }>(
      `/providers/${id}/activate`,
      { method: "POST" }
    ),
  deleteProvider: (id: string) =>
    reqJson<{ profiles: ProviderProfile[] }>(`/providers/${id}`, {
      method: "DELETE",
    }),
  testProvider: (payload: {
    baseUrl: string;
    apiKey?: string;
    profileId?: string;
    testModel?: string;
  }) =>
    reqJson<{
      ok: boolean;
      latencyMs: number;
      modelsCount?: number;
      detail: string;
    }>("/providers/test", { method: "POST", body: JSON.stringify(payload) }),
  fetchRemoteModels: (payload: {
    baseUrl: string;
    apiKey?: string;
    profileId?: string;
  }) =>
    reqJson<{
      ok: boolean;
      models: ModelEntry[];
      latencyMs: number;
      error?: string;
    }>("/providers/models", { method: "POST", body: JSON.stringify(payload) }),

  // Projects
  listProjects: () => reqJson<{ projects: ProjectItem[] }>("/projects"),
  createProject: (name: string, instructions = "") =>
    reqJson<{ id: string; projects: ProjectItem[] }>("/projects", {
      method: "POST",
      body: JSON.stringify({ name, instructions }),
    }),
  updateProject: (
    id: string,
    payload: { name?: string; instructions?: string }
  ) =>
    reqJson<{ projects: ProjectItem[] }>(`/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    reqJson<{ projects: ProjectItem[]; sessions: SessionItem[] }>(
      `/projects/${id}`,
      { method: "DELETE" }
    ),

  // Sessions
  listSessions: () => reqJson<{ sessions: SessionItem[] }>("/sessions"),
  createSession: (payload?: {
    projectId?: string | null;
    title?: string;
    incognito?: boolean;
  }) =>
    reqJson<{ session: SessionItem; sessions: SessionItem[] }>("/sessions", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  updateSession: (
    id: string,
    payload: {
      title?: string;
      projectId?: string | null;
      incognito?: boolean;
      sandboxOffline?: boolean;
      toolDefaults?: Partial<SessionToolDefaults>;
    }
  ) =>
    reqJson<{ sessions: SessionItem[] }>(`/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSession: (id: string, purgeWorkspace = true) =>
    reqJson<{ sessions: SessionItem[] }>(
      `/sessions/${id}?purgeWorkspace=${purgeWorkspace ? "1" : "0"}`,
      { method: "DELETE" }
    ),
  getSessionMessages: (id: string) =>
    reqJson<{ messages: StoredMessageRow[] }>(`/sessions/${id}/messages`),

  // Memory Ledger
  listMemory: (projectId?: string) =>
    reqJson<{ messages: StoredMessageRow[] }>(
      `/memory${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`
    ),
  createMemory: (payload: {
    role: "user" | "assistant";
    content: string;
    createdAt?: string;
    projectId?: string | null;
  }) =>
    reqJson<{ messages: StoredMessageRow[] }>("/memory", {
      method: "POST",
      body: JSON.stringify({ action: "create", ...payload }),
    }),
  updateMemory: (payload: {
    id: number;
    role: "user" | "assistant";
    content: string;
    createdAt?: string;
  }) =>
    reqJson<{ messages: StoredMessageRow[] }>("/memory", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: number) =>
    reqJson<{ messages: StoredMessageRow[] }>(`/memory?id=${id}`, {
      method: "DELETE",
    }),
  clearMemory: () =>
    reqJson<{ messages: StoredMessageRow[] }>("/memory", {
      method: "POST",
      body: JSON.stringify({ action: "clear" }),
    }),

  // Chat Stop
  stopChat: (sessionId: string) =>
    reqJson<{ stopped: boolean }>(`/chat/${sessionId}/stop`, {
      method: "POST",
    }),

  // Runtime Probe
  probeRuntime: () => reqJson<RuntimeProbe>("/runtime/probe"),
  bootstrapVenv: () =>
    reqJson<{ ok: boolean; output: string; probe: RuntimeProbe }>(
      "/runtime/bootstrap-venv",
      { method: "POST" }
    ),

  // Strict Context Vault
  listVaultFiles: () => reqJson<{ files: VaultFileItem[] }>("/vault/files"),
  uploadVaultFile: async (file: File) => {
    const res = await fetch(`${DAEMON_URL}/vault/files`, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { error?: string }).error || `Upload HTTP ${res.status}`
      );
    }
    return data as { file: VaultFileItem; files: VaultFileItem[] };
  },
  deleteVaultFile: (id: string) =>
    reqJson<{
      files: VaultFileItem[];
      sessions: SessionItem[];
      projects: ProjectItem[];
    }>(`/vault/files/${id}`, { method: "DELETE" }),
  setSessionVault: (sessionId: string, fileIds: string[]) =>
    reqJson<{ fileIds: string[]; sessions: SessionItem[] }>(
      `/sessions/${sessionId}/vault`,
      { method: "PUT", body: JSON.stringify({ fileIds }) }
    ),
  setProjectVault: (projectId: string, fileIds: string[]) =>
    reqJson<{ fileIds: string[]; projects: ProjectItem[] }>(
      `/projects/${projectId}/vault`,
      { method: "PUT", body: JSON.stringify({ fileIds }) }
    ),

  // Workspace & Artifacts
  getWorkspaceTree: (sessionId: string) =>
    reqJson<{ hasFiles: boolean; tree: WorkspaceNode[] }>(
      `/workspace/${encodeURIComponent(sessionId)}/tree`
    ),
  revealArtifact: (sessionId: string, relativePath: string) =>
    reqJson<{ ok: boolean }>(
      `/artifacts/${encodeURIComponent(sessionId)}/reveal`,
      { method: "POST", body: JSON.stringify({ relativePath }) }
    ),

  // BrowserOS neo MCP
  getBrowserOsStatus: (probe = false) =>
    reqJson<BrowserOsStatus>(`/browseros/status${probe ? "?probe=1" : ""}`),
  reconnectBrowserOs: () =>
    reqJson<BrowserOsStatus>("/browseros/reconnect", { method: "POST" }),
  launchBrowserOs: () =>
    reqJson<{ launched: boolean; status: BrowserOsStatus; message: string }>(
      "/browseros/launch",
      { method: "POST" }
    ),

  // Playbooks & Runs
  listPlaybooks: () => reqJson<{ playbooks: PlaybookItem[] }>("/playbooks"),
  savePlaybook: (payload: {
    id?: string;
    slug: string;
    title: string;
    description?: string;
    blocks: PlaybookBlock[];
    inputsSchema: PlaybookInputField[];
  }) =>
    reqJson<{ playbook: PlaybookItem; playbooks: PlaybookItem[] }>(
      "/playbooks",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  deletePlaybook: (id: string) =>
    reqJson<{ playbooks: PlaybookItem[] }>(`/playbooks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  exportPlaybooksUrl: (id?: string) =>
    `${DAEMON_URL}/playbooks/export${id ? `?id=${encodeURIComponent(id)}` : ""}`,
  importPlaybooks: (payload: unknown, mode: "rename" | "overwrite" = "rename") =>
    reqJson<{
      imported: PlaybookItem[];
      skipped: number;
      playbooks: PlaybookItem[];
    }>("/playbooks/import", {
      method: "POST",
      body: JSON.stringify({ payload, mode }),
    }),
  verifyPlaybook: (payload: {
    slug: string;
    title: string;
    inputsSchema: PlaybookInputField[];
    blocks: PlaybookBlock[];
    modelId?: string;
    profileId?: string;
  }) =>
    reqJson<{
      walkthrough: string;
      concerns: string[];
      suggestedBlocks: PlaybookBlock[] | null;
      suggestedPseudoCode: string | null;
    }>("/playbooks/verify", { method: "POST", body: JSON.stringify(payload) }),
  matchPlaybook: (prompt: string) =>
    reqJson<{ playbook: PlaybookItem | null }>("/playbooks/match", {
      method: "POST",
      body: JSON.stringify({ prompt }),
    }),
  listSessionRuns: (sessionId: string) =>
    reqJson<{ runs: PlaybookRunItem[] }>(
      `/sessions/${encodeURIComponent(sessionId)}/runs`
    ),
  startRun: (payload: {
    playbookId: string;
    sessionId: string;
    inputs: Record<string, string>;
    modelId?: string;
    profileId?: string;
    useBrowser?: boolean;
    useSandbox?: boolean;
    useVault?: boolean;
  }) =>
    reqJson<{ run: PlaybookRunItem }>("/runs/start", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  resumeRun: (
    runId: string,
    payload: {
      approved: boolean;
      selectedRowIndices?: number[];
      note?: string;
    }
  ) =>
    reqJson<{ run: PlaybookRunItem }>(`/runs/${encodeURIComponent(runId)}/resume`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  stopRun: (runId: string) =>
    reqJson<{ run: PlaybookRunItem }>(
      `/runs/${encodeURIComponent(runId)}/stop`,
      { method: "POST" }
    ),
};