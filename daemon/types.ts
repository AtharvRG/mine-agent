export interface ModelEntry {
  id: string;
  visionImg: boolean;
  visionVid: boolean;
  pinned?: boolean;
  isUtility?: boolean;
}

export interface ProviderProfileRow {
  id: string;
  name: string;
  base_url: string;
  api_keys_enc: string;
  max_rpm: number;
  use_models_endpoint: number;
  models_json: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ProviderProfileDTO {
  id: string;
  name: string;
  baseUrl: string;
  /** Masked keys for display by default; raw keys only returned if reveal=true */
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

export interface ProjectDTO {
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

export interface SessionDTO {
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

export interface StoredSource {
  number: string;
  title: string;
  url: string;
  query?: string;
  snippet?: string;
  quote?: string;
  provider?: string;
}

export interface ArtifactRef {
  id: string;
  filename: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface AgentStepSegmentDTO {
  step: number;
  reasoning: string;
  searches: {
    queries: string[];
    provider?: string;
    sources?: StoredSource[];
  }[];
  sandboxes: {
    callId: string;
    tool: "sandbox_exec" | "sandbox_install";
    language: string;
    code: string;
    filename?: string;
    offline?: boolean;
    state: "output-available" | "output-error";
    output: string;
    stderr: string;
    exitCode?: number;
    durationMs?: number;
  }[];
  toolCalls: {
    callId: string;
    tool: string;
    state: "output-available" | "output-error";
    input?: unknown;
    output?: string;
    errorText?: string;
  }[];
  response: string;
  done: boolean;
}

export interface StoredMessage {
  id: number;
  session_id: string;
  project_id: string | null;
  role: "user" | "assistant";
  content: string;
  reasoning: string;
  sources_json: string;
  artifacts_json: string;
  segments_json: string;
  created_at: string;
  matchReason?: string;
}

export type RunStatus =
  | "running"
  | "paused"
  | "queued_browser"
  | "done"
  | "failed"
  | "cancelled";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  totalTokens: number;
}

export interface MemoryGateDecision {
  should_store: boolean;
  category:
    | "pricing_snapshot"
    | "decision"
    | "fact_check"
    | "user_preference"
    | "project_context"
    | "ephemeral";
  reason: string;
  storageAction?: "inserted" | "consolidated" | "skipped";
  consolidatedIntoId?: number;
  similarityScore?: number;
}

export interface DaemonGlobalEvent {
  type:
    | "daemon_ready"
    | "session_updated"
    | "session_deleted"
    | "project_updated"
    | "provider_updated"
    | "run_status"
    | "browseros_status";
  payload: Record<string, unknown>;
  timestamp: string;
}

export interface VaultFileDTO {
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

export interface RuntimeProbeDTO {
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

export interface BrowserOsStatusDTO {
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

export interface PlaybookDTO {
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

export interface PlaybookRunCursor {
  currentBlockId?: string;
  currentStepLabel?: string;
  completedSteps: number;
  iteration?: number;
  totalIterations?: number;
  logs: string[];
}

export interface PlaybookRunDTO {
  id: string;
  playbookId: string;
  playbookSlug: string;
  playbookTitle: string;
  sessionId: string;
  status: RunStatus;
  cursor: PlaybookRunCursor;
  inputs: Record<string, string>;
  vars: Record<string, unknown>;
  tables: Record<string, Record<string, unknown>[]>;
  dedupeCount: number;
  pausePrompt: PausePromptState | null;
  errorText: string | null;
  createdAt: string;
  updatedAt: string;
}