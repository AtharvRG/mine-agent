"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowUpIcon,
  CheckIcon,
  CompassIcon,
  CopyIcon,
  DatabaseIcon,
  FolderOpenIcon,
  GlobeIcon,
  LayersIcon,
  Loader2Icon,
  LockIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SquareIcon,
  TerminalIcon,
} from "lucide-react";

import {
  PromptInput,
  PromptInputAction,
  PromptInputActions,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtItem,
  ChainOfThoughtStep,
  ChainOfThoughtTrigger,
} from "@/components/ai-elements/chain-of-thought";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
  MessageResponse,
  type CitationItem,
} from "@/components/ai-elements/message";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { ModelSelector } from "@/components/ai-elements/model-selector";
import { ContextMeter } from "@/components/ai-elements/context";
import {
  Source,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from "@/components/ai-elements/sources";
import { TextShimmer } from "@/components/ui/text-shimmer";

import { Sidebar } from "@/components/shell/sidebar";
import { Navbar } from "@/components/shell/navbar";
import { SettingsModal } from "@/components/shell/settings-modal";
import { MemoryModal } from "@/components/shell/memory-modal";
import { VaultModal } from "@/components/shell/vault-modal";
import { WorkspaceModal } from "@/components/shell/workspace-modal";
import { PlaybookModal } from "@/components/shell/playbook-modal";
import {
  PlaybookLaunchCard,
  PlaybookLiveRunCard,
} from "@/components/shell/playbook-run-card";
import { AttachmentsBar } from "@/components/ai-elements/attachments";
import { ArtifactCard } from "@/components/ai-elements/artifact";
import {
  SandboxCard,
  type SandboxExecutionTrace,
} from "@/components/ai-elements/sandbox";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
  type ToolExecutionState,
} from "@/components/ai-elements/tool";
import { QueueCard } from "@/components/ai-elements/queue";

import {
  DAEMON_URL,
  daemonApi,
  type ProjectItem,
  type ProviderProfile,
  type SessionItem,
  type SessionToolDefaults,
  type StoredMessageRow,
  type TokenUsage,
  type ArtifactRef,
  type VaultFileItem,
  type BrowserOsStatus,
  type PlaybookItem,
  type PlaybookRunItem,
} from "@/lib/daemon-client";

interface MemoryItemTrace {
  id: number;
  role: string;
  created_at: string;
  matchReason: string;
  preview: string;
}

interface SearchStepTrace {
  queries: string[];
  provider?: string;
  sources?: CitationItem[];
}

interface MemoryGateTrace {
  should_store: boolean;
  category: string;
  reason: string;
  storageAction?: "inserted" | "consolidated" | "skipped";
  consolidatedIntoId?: number;
  similarityScore?: number;
}

interface ToolCallTrace {
  callId: string;
  tool: string;
  state: ToolExecutionState;
  input?: unknown;
  output?: string;
  errorText?: string;
}

interface TelemetryTrace {
  memories?: MemoryItemTrace[];
  memoryTelemetry?: string[];
  searches?: SearchStepTrace[];
  sandboxes?: SandboxExecutionTrace[];
  toolCalls?: ToolCallTrace[];
  browserQueue?: { activeOwner: string; position: number } | null;
  memoryGate?: MemoryGateTrace;
  reasoningText?: string;
  statusLog: string[];
}

interface AgentStepSegment {
  step: number;
  reasoning: string;
  searches: SearchStepTrace[];
  sandboxes: SandboxExecutionTrace[];
  toolCalls: ToolCallTrace[];
  response: string;
  done: boolean;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  sources?: CitationItem[];
  artifacts?: ArtifactRef[];
  segments?: AgentStepSegment[];
  trace?: TelemetryTrace;
}

const emptySubscribe = () => () => {};

function subscribeTheme(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("mine-agent-theme-change", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("mine-agent-theme-change", callback);
  };
}

function getThemeSnapshot(): "dark" | "light" {
  return window.localStorage.getItem("mine-agent-theme") === "light"
    ? "light"
    : "dark";
}

let cachedIntroPlayed: boolean | null = null;
function getIntroPlayedSnapshot(): boolean {
  if (cachedIntroPlayed === null) {
    cachedIntroPlayed =
      window.sessionStorage.getItem("mine-agent-intro-played") === "1";
  }
  return cachedIntroPlayed;
}

let cachedIntroPolarity: "dark" | "light" | null = null;
function getIntroPolaritySnapshot(): "dark" | "light" {
  if (cachedIntroPolarity === null) {
    cachedIntroPolarity =
      window.localStorage.getItem("mine-agent-theme") === "light"
        ? "dark"
        : "light";
  }
  return cachedIntroPolarity;
}

function upsertSessionRun(
  prev: PlaybookRunItem[],
  incoming: PlaybookRunItem,
  onlyIfMissing = false
): PlaybookRunItem[] {
  const unique = prev.filter(
    (item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx
  );
  const idx = unique.findIndex((r) => r.id === incoming.id);
  if (idx >= 0) {
    if (onlyIfMissing) return unique;
    const copy = [...unique];
    copy[idx] = incoming;
    return copy;
  }
  return [incoming, ...unique];
}

export default function MineAgentPage() {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    () => "dark" as const
  );

  const handleThemeChange = useCallback((next: "dark" | "light") => {
    window.localStorage.setItem("mine-agent-theme", next);
    window.dispatchEvent(new Event("mine-agent-theme-change"));
  }, []);

  const introThemePolarity = useSyncExternalStore(
    emptySubscribe,
    getIntroPolaritySnapshot,
    () => "light" as const
  );

  const introAlreadyPlayed = useSyncExternalStore(
    emptySubscribe,
    getIntroPlayedSnapshot,
    () => true
  );

  const [introStage, setIntroStage] = useState<number>(1);
  const showIntroCurtain = isClient && !introAlreadyPlayed && introStage < 8;

  // App shell state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [daemonOnline, setDaemonOnline] = useState(true);
  const [browserOsStatus, setBrowserOsStatus] = useState<BrowserOsStatus>({
    connected: false,
    mcpUrl: "http://127.0.0.1:9200/mcp",
    toolCount: 0,
    toolNames: [],
    activeOwner: null,
    queuedOwners: [],
    resolvedExePath: null,
    lastError: null,
  });
  const [browserOsBusy, setBrowserOsBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Persistent domain state
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [selectedModelId, setSelectedModelId] = useState<string>("");
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [playbooks, setPlaybooks] = useState<PlaybookItem[]>([]);
  const [showPlaybooks, setShowPlaybooks] = useState(false);
  const [editingPlaybookId, setEditingPlaybookId] = useState<string | null>(null);
  const [pendingPlaybookLaunch, setPendingPlaybookLaunch] =
    useState<PlaybookItem | null>(null);
  const [sessionRuns, setSessionRuns] = useState<PlaybookRunItem[]>([]);
  const [memoryRows, setMemoryRows] = useState<StoredMessageRow[]>([]);
  const [vaultFiles, setVaultFiles] = useState<VaultFileItem[]>([]);
  const [draftVaultFileIds, setDraftVaultFileIds] = useState<string[]>([]);
  const [lastUsage, setLastUsage] = useState<TokenUsage | null>(null);

  // Tool toggles (Web + Sandbox default ON, Browser + Vault opt-in)
  const [tools, setTools] = useState<SessionToolDefaults>({
    web: true,
    browser: false,
    sandbox: true,
    vault: false,
  });
  const [sandboxOffline, setSandboxOffline] = useState(false);

  // Composer & Modals
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [showVault, setShowVault] = useState(false);
  const [showWorkspace, setShowWorkspace] = useState(false);

  const turnCounterRef = useRef(1);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const activeSessionIdRef = useRef(activeSessionId);
  const introTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const handleOpenBrowserOs = async () => {
    setBrowserOsBusy(true);
    try {
      const result = await daemonApi.launchBrowserOs();
      setBrowserOsStatus(result.status);
      showToast(result.message);
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to launch BrowserOS"
      );
    } finally {
      setBrowserOsBusy(false);
    }
  };

  const handleReconnectBrowserOs = async () => {
    setBrowserOsBusy(true);
    try {
      const status = await daemonApi.reconnectBrowserOs();
      setBrowserOsStatus(status);
      showToast(
        status.connected
          ? `Connected to BrowserOS neo (${status.toolCount} tools)`
          : status.lastError || "BrowserOS neo offline"
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Reconnect failed");
    } finally {
      setBrowserOsBusy(false);
    }
  };

  // Sync theme to <html>
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Choreographed intro curtain (once per browser session, post-hydration)
  useEffect(() => {
    if (!isClient || introAlreadyPlayed) return;
    window.sessionStorage.setItem("mine-agent-intro-played", "1");
    introTimersRef.current = [
      setTimeout(() => setIntroStage(2), 850),
      setTimeout(() => setIntroStage(3), 1200),
      setTimeout(() => setIntroStage(4), 2050),
      setTimeout(() => setIntroStage(5), 2400),
      setTimeout(() => setIntroStage(6), 3150),
      setTimeout(() => setIntroStage(7), 3450),
      setTimeout(() => setIntroStage(8), 4550),
    ];
    return () => introTimersRef.current.forEach(clearTimeout);
  }, [isClient, introAlreadyPlayed]);

  const handleSkipIntro = useCallback(() => {
    if (introStage >= 7) return;
    introTimersRef.current.forEach(clearTimeout);
    setIntroStage(7);
    introTimersRef.current = [setTimeout(() => setIntroStage(8), 1100)];
  }, [introStage]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.isActive) || profiles[0] || null,
    [profiles]
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const activeProject = useMemo(
    () =>
      activeSession?.projectId
        ? projects.find((p) => p.id === activeSession.projectId) || null
        : null,
    [projects, activeSession]
  );

  const activeVaultFileIds = activeSession
    ? activeSession.vaultFileIds
    : draftVaultFileIds;

  const attachedVaultFiles = useMemo(
    () => vaultFiles.filter((f) => activeVaultFileIds.includes(f.id)),
    [vaultFiles, activeVaultFileIds]
  );

  const loadSessionMessages = useCallback(async (sessionId: string) => {
    try {
      const res = await daemonApi.getSessionMessages(sessionId);
      const turns: ChatTurn[] = res.messages.map((r) => {
        let parsedSources: CitationItem[] = [];
        try {
          parsedSources = JSON.parse(r.sources_json || "[]");
        } catch {
          parsedSources = [];
        }
        let parsedArtifacts: ArtifactRef[] = [];
        try {
          parsedArtifacts = JSON.parse(r.artifacts_json || "[]");
        } catch {
          parsedArtifacts = [];
        }
        let parsedSegments: AgentStepSegment[] = [];
        try {
          parsedSegments = JSON.parse(r.segments_json || "[]");
        } catch {
          parsedSegments = [];
        }
        return {
          id: `db-${r.id}`,
          role: r.role,
          content: r.content,
          created_at: r.created_at,
          sources: parsedSources,
          artifacts: parsedArtifacts,
          segments: parsedSegments.length > 0 ? parsedSegments : undefined,
          trace: r.reasoning
            ? { reasoningText: r.reasoning, statusLog: [] }
            : undefined,
        };
      });
      setMessages(turns);
      setLastUsage(null);
    } catch {
      setMessages([]);
    }
  }, []);

  // Initial load + global SSE subscription
  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const [
          health,
          provRes,
          projRes,
          sessRes,
          memRes,
          vaultRes,
          bStatus,
          pbRes,
        ] = await Promise.all([
          daemonApi.health(),
          daemonApi.listProviders(),
          daemonApi.listProjects(),
          daemonApi.listSessions(),
          daemonApi.listMemory(),
          daemonApi.listVaultFiles(),
          daemonApi.getBrowserOsStatus(false),
          daemonApi.listPlaybooks(),
        ]);
        if (!active) return;

        setDaemonOnline(health.ok);
        setBrowserOsStatus(bStatus);
        setProfiles(provRes.profiles);
        setProjects(projRes.projects);
        setSessions(sessRes.sessions);
        setMemoryRows(memRes.messages);
        setVaultFiles(vaultRes.files);
        setPlaybooks(pbRes.playbooks);

        const actProv =
          provRes.profiles.find((p) => p.isActive) || provRes.profiles[0];
        if (actProv && actProv.models.length > 0) {
          setSelectedModelId((cur) =>
            actProv.models.some((m) => m.id === cur)
              ? cur
              : actProv.models[0].id
          );
        }
      } catch {
        if (active) setDaemonOnline(false);
      }
    }

    void init();

    const es = new EventSource(`${DAEMON_URL}/events`);
    es.onopen = () => setDaemonOnline(true);
    es.onerror = () => setDaemonOnline(false);
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type: string };
        if (
          parsed.type === "session_updated" ||
          parsed.type === "session_deleted" ||
          parsed.type === "run_status"
        ) {
          daemonApi
            .listSessions()
            .then((r) => setSessions(r.sessions))
            .catch(() => {});
        } else if (parsed.type === "project_updated") {
          daemonApi
            .listProjects()
            .then((r) => setProjects(r.projects))
            .catch(() => {});
        } else if (parsed.type === "provider_updated") {
          daemonApi
            .listProviders()
            .then((r) => setProfiles(r.profiles))
            .catch(() => {});
        } else if (parsed.type === "browseros_status" && "payload" in parsed) {
          setBrowserOsStatus(
            (parsed as { payload: BrowserOsStatus }).payload
          );
        }
        if (parsed.type === "run_status" && "payload" in parsed) {
          const payload = (parsed as {
            payload: { run?: PlaybookRunItem; sessionId?: string };
          }).payload;
          if (payload.run) {
            const incoming = payload.run;
            setSessionRuns((prev) => upsertSessionRun(prev, incoming));
            if (
              incoming.status === "done" &&
              activeSessionIdRef.current === incoming.sessionId
            ) {
              void loadSessionMessages(incoming.sessionId);
            }
          }
        }
      } catch {
        // ignore
      }
    };

    return () => {
      active = false;
      es.close();
    };
  }, [loadSessionMessages]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, loading]);

  const handleSelectSession = async (id: string) => {
    setActiveSessionId(id);
    setPendingPlaybookLaunch(null);
    setSessionRuns([]);
    const found = sessions.find((s) => s.id === id);
    if (found) {
      setTools(found.toolDefaults);
      setSandboxOffline(found.sandboxOffline);
    }
    await Promise.all([
      loadSessionMessages(id),
      daemonApi
        .listSessionRuns(id)
        .then((r) => setSessionRuns(r.runs))
        .catch(() => setSessionRuns([])),
    ]);
  };

  const handleNewChat = async (opts?: {
    projectId?: string | null;
    incognito?: boolean;
  }) => {
    setSessionRuns([]);
    setPendingPlaybookLaunch(null);
    if (!opts?.projectId && !opts?.incognito) {
      // Clean empty canvas; session created lazily on first send
      setActiveSessionId(null);
      setMessages([]);
      setLastUsage(null);
      setDraftVaultFileIds([]);
      return;
    }
    const res = await daemonApi.createSession({
      projectId: opts.projectId ?? null,
      incognito: opts.incognito ?? false,
    });
    setSessions(res.sessions);
    setActiveSessionId(res.session.id);
    setTools(res.session.toolDefaults);
    setSandboxOffline(res.session.sandboxOffline);
    setMessages([]);
    setLastUsage(null);
  };

  const handleStartPlaybookRun = async (
    pb: PlaybookItem,
    runInputs: Record<string, string>
  ) => {
    if (!activeProfile) {
      setShowSettings(true);
      showToast("Configure an AI provider profile before running a playbook.");
      return;
    }
    try {
      let sessionId = activeSessionId;
      if (!sessionId) {
        const created = await daemonApi.createSession({
          title: `Playbook: ${pb.title}`,
        });
        sessionId = created.session.id;
        setSessions(created.sessions);
        setActiveSessionId(sessionId);
      }
      setPendingPlaybookLaunch(null);
      const res = await daemonApi.startRun({
        playbookId: pb.id,
        sessionId,
        inputs: runInputs,
        modelId: selectedModelId,
        profileId: activeProfile.id,
        useBrowser: tools.browser || browserOsStatus.connected,
        useSandbox: tools.sandbox,
        useVault: tools.vault,
      });
      setSessionRuns((prev) => upsertSessionRun(prev, res.run, true));
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to start playbook run"
      );
    }
  };

  const handleToggleTool = async (key: keyof SessionToolDefaults) => {
    if (key === "vault") {
      if (!tools.vault) {
        const next = { ...tools, vault: true };
        setTools(next);
        setShowVault(true);
        if (activeSessionId) {
          await daemonApi
            .updateSession(activeSessionId, { toolDefaults: next })
            .catch(() => {});
        }
      } else {
        setShowVault(true);
      }
      return;
    }
    if (key === "browser" && !browserOsStatus.connected) {
      showToast(
        "BrowserOS neo offline — tasks will fall back to Zero-Key Web Search."
      );
    }
    const next = { ...tools, [key]: !tools[key] };
    setTools(next);
    if (activeSessionId) {
      await daemonApi
        .updateSession(activeSessionId, { toolDefaults: next })
        .catch(() => {});
    }
  };

  const handleToggleVaultFile = async (fileId: string) => {
    const current = activeVaultFileIds;
    const nextIds = current.includes(fileId)
      ? current.filter((id) => id !== fileId)
      : [...current, fileId];

    const nextTools = { ...tools, vault: nextIds.length > 0 };
    setTools(nextTools);

    if (activeSessionId) {
      const res = await daemonApi.setSessionVault(activeSessionId, nextIds);
      setSessions(res.sessions);
      await daemonApi
        .updateSession(activeSessionId, { toolDefaults: nextTools })
        .catch(() => {});
    } else {
      setDraftVaultFileIds(nextIds);
    }
  };

  const handleToggleSandboxOffline = async () => {
    const next = !sandboxOffline;
    setSandboxOffline(next);
    if (activeSessionId) {
      await daemonApi
        .updateSession(activeSessionId, { sandboxOffline: next })
        .catch(() => {});
    }
  };

  const handleStopStream = async () => {
    if (!activeSessionId) return;
    await daemonApi.stopChat(activeSessionId).catch(() => {});
    setLoading(false);
  };

  async function executeTurn(promptText: string, replaceAssistantId?: string) {
    const text = promptText.trim();
    if (!text || loading) return;

    if (!replaceAssistantId) {
      try {
        const matchRes = await daemonApi.matchPlaybook(text);
        if (matchRes.playbook) {
          setInput("");
          setPendingPlaybookLaunch(matchRes.playbook);
          return;
        }
      } catch {
        // Continue as a regular chat prompt if playbook matching is unavailable.
      }
    }

    if (!activeProfile) {
      setShowSettings(true);
      showToast("Add an AI provider profile first.");
      return;
    }

    // Lazily create a persistent session if starting from blank canvas
    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await daemonApi.createSession({
        projectId: null,
        incognito: false,
      });
      sessionId = created.session.id;
      setSessions(created.sessions);
      setActiveSessionId(sessionId);
      if (draftVaultFileIds.length > 0) {
        const vRes = await daemonApi.setSessionVault(
          sessionId,
          draftVaultFileIds
        );
        setSessions(vRes.sessions);
        setDraftVaultFileIds([]);
      }
      await daemonApi
        .updateSession(sessionId, { toolDefaults: tools, sandboxOffline })
        .catch(() => {});
    }

    if (!replaceAssistantId) setInput("");
    setLoading(true);

    const seq = turnCounterRef.current++;
    const nowIso = new Date().toISOString();
    const assistantId = replaceAssistantId || `assistant-${seq}`;

    const initialTrace: TelemetryTrace = {
      memories: [],
      memoryTelemetry: [],
      searches: [],
      sandboxes: [],
      toolCalls: [],
      browserQueue: null,
      reasoningText: "",
      statusLog: [],
    };

    if (replaceAssistantId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === replaceAssistantId
            ? {
                ...m,
                content: "",
                sources: [],
                artifacts: [],
                segments: [],
                trace: initialTrace,
              }
            : m
        )
      );
    } else {
      setMessages((prev) => [
        ...prev,
        { id: `user-${seq}`, role: "user", content: text, created_at: nowIso },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          created_at: nowIso,
          segments: [],
          trace: initialTrace,
        },
      ]);
    }

    try {
      const res = await fetch(`${DAEMON_URL}/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          message: text,
          modelId: selectedModelId,
          profileId: activeProfile.id,
          tools,
        }),
      });

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (reader) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);

          if (event.type === "answer_complete" && event.usage) {
            setLastUsage(event.usage as TokenUsage);
          }

          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const trace: TelemetryTrace = {
                memories: [...(m.trace?.memories || [])],
                memoryTelemetry: [...(m.trace?.memoryTelemetry || [])],
                searches: [...(m.trace?.searches || [])],
                sandboxes: [...(m.trace?.sandboxes || [])],
                toolCalls: [...(m.trace?.toolCalls || [])],
                browserQueue: m.trace?.browserQueue ?? null,
                memoryGate: m.trace?.memoryGate,
                reasoningText: m.trace?.reasoningText || "",
                statusLog: [...(m.trace?.statusLog || [])],
              };

              const segments: AgentStepSegment[] = (m.segments || []).map((s) => ({
                ...s,
                searches: [...s.searches],
                sandboxes: [...s.sandboxes],
                toolCalls: [...s.toolCalls],
              }));

              const ensureStep = (stepNum?: number): AgentStepSegment => {
                const target = stepNum || segments.length || 1;
                let found = segments.find((s) => s.step === target);
                if (!found) {
                  found = {
                    step: target,
                    reasoning: "",
                    searches: [],
                    sandboxes: [],
                    toolCalls: [],
                    response: "",
                    done: false,
                  };
                  segments.push(found);
                }
                return found;
              };

              if (event.type === "step_start") {
                ensureStep(event.step);
              } else if (event.type === "status") {
                trace.statusLog.push(event.detail);
              } else if (event.type === "memory") {
                trace.memories = event.items;
                trace.memoryTelemetry = event.telemetry;
              } else if (event.type === "reasoning_delta") {
                trace.reasoningText = (trace.reasoningText || "") + event.delta;
                ensureStep(event.step).reasoning += event.delta;
              } else if (event.type === "answer_delta") {
                ensureStep(event.step).response += event.delta;
                return { ...m, content: m.content + event.delta, segments, trace };
              } else if (event.type === "search_start") {
                trace.searches?.push({ queries: event.queries });
                ensureStep(event.step).searches.push({ queries: event.queries });
              } else if (event.type === "search_complete") {
                const lastIdx = (trace.searches?.length || 1) - 1;
                if (trace.searches && trace.searches[lastIdx]) {
                  trace.searches[lastIdx] = {
                    ...trace.searches[lastIdx],
                    provider: event.provider,
                    sources: event.sources,
                  };
                }
                const seg = ensureStep(event.step);
                const segLastIdx = seg.searches.length - 1;
                if (segLastIdx >= 0) {
                  seg.searches[segLastIdx] = {
                    ...seg.searches[segLastIdx],
                    provider: event.provider,
                    sources: event.sources,
                  };
                }
              } else if (event.type === "sandbox_start") {
                const newSb: SandboxExecutionTrace = {
                  callId: event.callId,
                  tool: event.tool,
                  language: event.language,
                  code: event.code,
                  filename: event.filename,
                  offline: event.offline,
                  state: "input-available",
                  output: "",
                  stderr: "",
                };
                trace.sandboxes?.push(newSb);
                ensureStep(event.step).sandboxes.push({ ...newSb });
              } else if (event.type === "sandbox_output") {
                const idx = trace.sandboxes?.findIndex(
                  (s) => s.callId === event.callId
                );
                if (idx !== undefined && idx >= 0 && trace.sandboxes) {
                  const prevSb = trace.sandboxes[idx];
                  trace.sandboxes[idx] = {
                    ...prevSb,
                    output: prevSb.output + event.chunk,
                    stderr:
                      event.stream === "stderr"
                        ? prevSb.stderr + event.chunk
                        : prevSb.stderr,
                  };
                }
                const seg = ensureStep(event.step);
                const sIdx = seg.sandboxes.findIndex(
                  (s) => s.callId === event.callId
                );
                if (sIdx >= 0) {
                  const prevSb = seg.sandboxes[sIdx];
                  seg.sandboxes[sIdx] = {
                    ...prevSb,
                    output: prevSb.output + event.chunk,
                    stderr:
                      event.stream === "stderr"
                        ? prevSb.stderr + event.chunk
                        : prevSb.stderr,
                  };
                }
              } else if (event.type === "sandbox_complete") {
                const idx = trace.sandboxes?.findIndex(
                  (s) => s.callId === event.callId
                );
                if (idx !== undefined && idx >= 0 && trace.sandboxes) {
                  const prevSb = trace.sandboxes[idx];
                  trace.sandboxes[idx] = {
                    ...prevSb,
                    state:
                      event.exitCode === 0 ? "output-available" : "output-error",
                    exitCode: event.exitCode,
                    durationMs: event.durationMs,
                    output: event.stdout || event.stderr || prevSb.output,
                    stderr: event.stderr || prevSb.stderr,
                  };
                }
                const seg = ensureStep(event.step);
                const sIdx = seg.sandboxes.findIndex(
                  (s) => s.callId === event.callId
                );
                if (sIdx >= 0) {
                  const prevSb = seg.sandboxes[sIdx];
                  seg.sandboxes[sIdx] = {
                    ...prevSb,
                    state:
                      event.exitCode === 0 ? "output-available" : "output-error",
                    exitCode: event.exitCode,
                    durationMs: event.durationMs,
                    output: event.stdout || event.stderr || prevSb.output,
                    stderr: event.stderr || prevSb.stderr,
                  };
                }
                if (Array.isArray(event.artifacts) && event.artifacts.length > 0) {
                  return {
                    ...m,
                    artifacts: [
                      ...(m.artifacts || []),
                      ...(event.artifacts as ArtifactRef[]),
                    ],
                    segments,
                    trace,
                  };
                }
              } else if (event.type === "browser_queue") {
                trace.browserQueue = event.queued
                  ? {
                      activeOwner: String(event.activeOwner || "another run"),
                      position: Number(event.position || 1),
                    }
                  : null;
              } else if (event.type === "tool_event") {
                const idx = trace.toolCalls?.findIndex(
                  (tool) => tool.callId === event.callId
                );
                if (idx !== undefined && idx >= 0 && trace.toolCalls) {
                  trace.toolCalls[idx] = {
                    ...trace.toolCalls[idx],
                    state: event.state,
                    output: event.output ?? trace.toolCalls[idx].output,
                    errorText:
                      event.errorText ?? trace.toolCalls[idx].errorText,
                  };
                } else {
                  trace.toolCalls?.push({
                    callId: event.callId,
                    tool: event.tool,
                    state: event.state,
                    input: event.input,
                    output: event.output,
                    errorText: event.errorText,
                  });
                }
                const seg = ensureStep(event.step);
                const tIdx = seg.toolCalls.findIndex(
                  (tool) => tool.callId === event.callId
                );
                if (tIdx >= 0) {
                  seg.toolCalls[tIdx] = {
                    ...seg.toolCalls[tIdx],
                    state: event.state,
                    output: event.output ?? seg.toolCalls[tIdx].output,
                    errorText: event.errorText ?? seg.toolCalls[tIdx].errorText,
                  };
                } else {
                  seg.toolCalls.push({
                    callId: event.callId,
                    tool: event.tool,
                    state: event.state,
                    input: event.input,
                    output: event.output,
                    errorText: event.errorText,
                  });
                }
                if (Array.isArray(event.artifacts) && event.artifacts.length > 0) {
                  return {
                    ...m,
                    artifacts: [
                      ...(m.artifacts || []),
                      ...(event.artifacts as ArtifactRef[]),
                    ],
                    segments,
                    trace,
                  };
                }
              } else if (event.type === "step_complete") {
                const s = ensureStep(event.step);
                s.done = true;
                if (event.response) s.response = event.response;
              } else if (event.type === "memory_gate") {
                trace.memoryGate = event.gate;
              } else if (event.type === "answer_complete") {
                if (event.reasoning) trace.reasoningText = event.reasoning;
                return {
                  ...m,
                  content: event.content,
                  sources: event.sources,
                  artifacts: event.artifacts || m.artifacts,
                  segments:
                    Array.isArray(event.segments) && event.segments.length > 0
                      ? (event.segments as AgentStepSegment[])
                      : segments,
                  trace,
                };
              } else if (event.type === "error") {
                return { ...m, content: `Error: ${event.message}`, segments, trace };
              }

              return { ...m, segments, trace };
            })
          );
        }
      }

      const [memRes, sessRes] = await Promise.all([
        daemonApi.listMemory(),
        daemonApi.listSessions(),
      ]);
      setMemoryRows(memRes.messages);
      setSessions(sessRes.sessions);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Stream interrupted");
    } finally {
      setLoading(false);
    }
  }

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 1600);
  };

  const isConversationActive =
    messages.length > 0 ||
    sessionRuns.length > 0 ||
    pendingPlaybookLaunch !== null;
  const slashMatches = useMemo(() => {
    if (!input.startsWith("/")) return [];
    const query = input.slice(1).toLowerCase().trim();
    return playbooks
      .filter(
        (playbook) =>
          !query ||
          playbook.slug.includes(query) ||
          playbook.title.toLowerCase().includes(query)
      )
      .slice(0, 6);
  }, [input, playbooks]);
  const introIsLight = introThemePolarity === "light";

  const renderPromptBox = () => (
    <div className="relative w-full">
      {slashMatches.length > 0 && (
        <div className="absolute bottom-full left-0 right-0 z-30 mb-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 shadow-2xl animate-reveal-up">
          <div className="px-2.5 py-1 font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
            Saved Playbooks
          </div>
          {slashMatches.map((playbook) => (
            <button
              key={playbook.id}
              type="button"
              onClick={() => {
                setInput("");
                setPendingPlaybookLaunch(playbook);
              }}
              className="w-full flex items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-[var(--bg-pill)] cursor-pointer"
            >
              <span className="font-tech text-xs text-[var(--fg-primary)]">
                /{playbook.slug}
              </span>
              <span className="text-xs text-[var(--fg-muted)] truncate ml-3">
                {playbook.title}
              </span>
            </button>
          ))}
        </div>
      )}
      <PromptInput
        value={input}
        onValueChange={setInput}
        isLoading={loading}
        onSubmit={() => executeTurn(input)}
        className="w-full"
      >
      {tools.vault && attachedVaultFiles.length > 0 && (
        <AttachmentsBar
          items={attachedVaultFiles.map((f) => ({
            id: f.id,
            filename: f.filename,
            mimeType: f.mimeType,
            badge: f.isChunked ? `${f.chunkCount}c` : undefined,
          }))}
          onRemove={handleToggleVaultFile}
        />
      )}
      <PromptInputTextarea
        placeholder={
          isConversationActive
            ? "Follow up, run a tool, or /playbook..."
            : "Ask anything, inspect the web, or run a local task..."
        }
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
        <PromptInputActions className="flex-wrap">
          {/* 1. Web Search */}
          <PromptInputAction tooltip="Zero-Key parallel web_search">
            <button
              type="button"
              onClick={() => handleToggleTool("web")}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-tech uppercase tracking-wider transition-colors cursor-pointer ${
                tools.web
                  ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <GlobeIcon className="size-3" />
              <span>Web</span>
            </button>
          </PromptInputAction>

          {/* 2. BrowserOS neo */}
          <PromptInputAction
            tooltip={
              browserOsStatus.connected
                ? "BrowserOS neo MCP automation"
                : "BrowserOS neo offline (falls back to Web Search)"
            }
          >
            <button
              type="button"
              onClick={() => handleToggleTool("browser")}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-tech uppercase tracking-wider transition-colors cursor-pointer ${
                tools.browser
                  ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <CompassIcon className="size-3" />
              <span>Browser</span>
            </button>
          </PromptInputAction>

          {/* 3. Sandbox + Offline Lock */}
          <div className="inline-flex items-center rounded-full border border-[var(--border-hairline)] overflow-hidden">
            <PromptInputAction tooltip="Local Python & Go execution sandbox">
              <button
                type="button"
                onClick={() => handleToggleTool("sandbox")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-tech uppercase tracking-wider transition-colors cursor-pointer ${
                  tools.sandbox
                    ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <TerminalIcon className="size-3" />
                <span>Sandbox</span>
              </button>
            </PromptInputAction>
            {tools.sandbox && (
              <PromptInputAction
                tooltip={
                  sandboxOffline
                    ? "Sandbox Offline Lock ON (only pip/go install allowed)"
                    : "Sandbox network enabled (click to lock offline)"
                }
              >
                <button
                  type="button"
                  onClick={handleToggleSandboxOffline}
                  className={`px-2 py-1 text-[10px] transition-colors cursor-pointer border-l border-[var(--border-hairline)] ${
                    sandboxOffline
                      ? "bg-amber-500/20 text-amber-400"
                      : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  }`}
                  aria-label="Toggle sandbox offline mode"
                >
                  <LockIcon className="size-3" />
                </button>
              </PromptInputAction>
            )}
          </div>

          {/* 4. Vault */}
          <PromptInputAction tooltip="Strict Personal Context Vault (Phase 3)">
            <button
              type="button"
              onClick={() => handleToggleTool("vault")}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-tech uppercase tracking-wider transition-colors cursor-pointer ${
                tools.vault
                  ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <LayersIcon className="size-3" />
              <span>Vault</span>
            </button>
          </PromptInputAction>

          {activeSessionId && (
            <PromptInputAction tooltip="Browse session workspace files">
              <button
                type="button"
                onClick={() => setShowWorkspace(true)}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-tech uppercase tracking-wider text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-pill)] cursor-pointer"
              >
                <FolderOpenIcon className="size-3" />
                <span>Files</span>
              </button>
            </PromptInputAction>
          )}

          <span className="h-3.5 w-px bg-[var(--border-hairline)] mx-0.5" />

          {/* Searchable Model Selector */}
          <ModelSelector
            activeProfile={activeProfile}
            selectedModelId={selectedModelId}
            onSelectModel={setSelectedModelId}
            onOpenSettings={() => setShowSettings(true)}
          />
        </PromptInputActions>

        <div className="flex items-center gap-1.5">
          <ContextMeter usage={lastUsage} />

          {loading ? (
            <button
              type="button"
              onClick={handleStopStream}
              aria-label="Stop generation"
              className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <SquareIcon className="size-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim()}
              onClick={() => executeTurn(input)}
              aria-label="Send message"
              className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--fg-primary)] text-[var(--bg-canvas)] transition-transform duration-150 hover:scale-105 active:scale-95 disabled:opacity-20 cursor-pointer"
            >
              <ArrowUpIcon className="size-4 stroke-[2.2]" />
            </button>
          )}
        </div>
      </div>
      </PromptInput>
    </div>
  );

  return (
    <div className="relative min-h-screen flex bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
      {/* CINEMATIC INTRO CURTAIN (Once per browser session) */}
      {showIntroCurtain && (
        <div
          onClick={handleSkipIntro}
          className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden transition-transform duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            introIsLight
              ? "bg-[#F4F1EA] text-[#141413]"
              : "bg-[#111110] text-[#F4F1EA]"
          } ${
            introStage >= 7
              ? "-translate-y-full pointer-events-none"
              : "translate-y-0"
          }`}
        >
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.055]"
            aria-hidden="true"
          >
            <filter id="mine-agent-intro-grain">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.82"
                numOctaves="3"
                stitchTiles="stitch"
              />
            </filter>
            <rect width="100%" height="100%" filter="url(#mine-agent-intro-grain)" />
          </svg>
          <div className="pointer-events-none absolute inset-0 backdrop-blur-[1.5px]" />

          <div
            className={`absolute max-w-3xl px-6 text-center font-editorial text-3xl sm:text-5xl md:text-6xl leading-[1.12] tracking-tight transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              introStage === 1
                ? "opacity-100 translate-y-0 blur-none"
                : introStage === 2
                  ? "opacity-0 -translate-y-4 blur-md"
                  : "opacity-0 translate-y-3 blur-sm pointer-events-none"
            }`}
          >
            Local Autonomy + Deterministic Playbooks
          </div>

          <div
            className={`absolute px-6 text-center font-editorial italic text-3xl sm:text-5xl tracking-tight transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              introStage === 3
                ? "opacity-100 translate-y-0 blur-none"
                : introStage === 4
                  ? "opacity-0 -translate-y-4 blur-md"
                  : "opacity-0 translate-y-3 blur-sm pointer-events-none"
            }`}
          >
            MineAI — built to execute, kept under your control
          </div>

          <div
            className={`absolute px-6 text-center font-editorial text-6xl sm:text-7xl tracking-tight transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              introStage === 5
                ? "opacity-100 translate-y-0 blur-none"
                : introStage >= 6
                  ? "opacity-0 -translate-y-5 blur-md"
                  : "opacity-0 translate-y-3 blur-sm pointer-events-none"
            }`}
          >
            Mine
          </div>
        </div>
      )}

      {/* COLLAPSIBLE SIDEBAR */}
      <Sidebar
        open={sidebarOpen}
        projects={projects}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onCreateProject={async (name) => {
          const res = await daemonApi.createProject(name);
          setProjects(res.projects);
        }}
        onRenameProject={async (id, name) => {
          const res = await daemonApi.updateProject(id, { name });
          setProjects(res.projects);
        }}
        onDeleteProject={async (id) => {
          const res = await daemonApi.deleteProject(id);
          setProjects(res.projects);
          setSessions(res.sessions);
        }}
        onRenameSession={async (id, title) => {
          const res = await daemonApi.updateSession(id, { title });
          setSessions(res.sessions);
        }}
        onDeleteSession={async (id) => {
          let hasWorkspaceFiles: boolean;
          try {
            const ws = await daemonApi.getWorkspaceTree(id);
            hasWorkspaceFiles = ws.hasFiles;
          } catch (err: unknown) {
            showToast(
              err instanceof Error
                ? `Unable to inspect workspace: ${err.message}`
                : "Unable to inspect workspace before deleting chat."
            );
            return;
          }
          const purge =
            !hasWorkspaceFiles ||
            window.confirm(
              "This chat has generated workspace files. Delete the workspace folder too? (Click Cancel to keep files on disk.)"
            );
          const res = await daemonApi.deleteSession(id, purge);
          setSessions(res.sessions);
          if (activeSessionId === id) {
            setActiveSessionId(null);
            setMessages([]);
          }
        }}
        onOpenSettings={() => setShowSettings(true)}
        onOpenVault={() => setShowVault(true)}
        onOpenPlaybooks={() => {
          setEditingPlaybookId(null);
          setShowPlaybooks(true);
        }}
        vaultCount={vaultFiles.length}
        playbookCount={playbooks.length}
      />

      {/* MAIN WORKSPACE COLUMN */}
      <div
        className={`flex-1 min-w-0 flex flex-col min-h-screen transition-[filter,transform] duration-[1050ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          showIntroCurtain && introStage < 7
            ? "blur-md scale-[0.99]"
            : "blur-none scale-100"
        }`}
      >
        <Navbar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          activeSession={activeSession}
          activeProject={activeProject}
          memoryCount={memoryRows.length}
          onOpenMemory={() => setShowMemory(true)}
          theme={theme}
          onThemeChange={handleThemeChange}
          daemonOnline={daemonOnline}
          browserOsStatus={browserOsStatus}
          browserOsBusy={browserOsBusy}
          onOpenBrowserOs={handleOpenBrowserOs}
          onReconnectBrowserOs={handleReconnectBrowserOs}
        />

        {!isConversationActive ? (
          <main className="flex-1 flex flex-col items-center justify-center px-4 py-12">
            <div className="w-full max-w-[720px] space-y-8 animate-reveal-up">
              <div className="text-center space-y-2">
                <h1 className="font-editorial text-4xl sm:text-5xl md:text-[54px] font-normal tracking-tight leading-[1.08] text-[var(--fg-primary)]">
                  What should we <span className="italic">execute</span> today?
                </h1>
                {!activeProfile && (
                  <p className="font-tech text-xs text-[var(--fg-muted)]">
                    No provider configured yet —{" "}
                    <button
                      type="button"
                      onClick={() => setShowSettings(true)}
                      className="underline text-[var(--fg-primary)] cursor-pointer"
                    >
                      open Settings
                    </button>{" "}
                    to add your endpoint & keys.
                  </p>
                )}
              </div>

              {renderPromptBox()}
            </div>
          </main>
        ) : (
          <>
            <Conversation>
              <ConversationContent>
                {messages.map((m, index) => {
                  const isLast = index === messages.length - 1;
                  const isStreamingThis = loading && isLast;

                  if (m.role === "user") {
                    return (
                      <div key={m.id} className="flex justify-end animate-reveal-up">
                        <div className="bg-[var(--bg-pill)] border border-[var(--border-hairline)] text-[var(--fg-primary)] rounded-2xl px-4 py-2.5 max-w-[80%] text-[15px] leading-6 whitespace-pre-wrap">
                          {m.content}
                        </div>
                      </div>
                    );
                  }

                  const renderedSegments: AgentStepSegment[] =
                    m.segments && m.segments.length > 0
                      ? m.segments
                      : [
                          {
                            step: 1,
                            reasoning: m.trace?.reasoningText || "",
                            searches: m.trace?.searches || [],
                            sandboxes: m.trace?.sandboxes || [],
                            toolCalls: m.trace?.toolCalls || [],
                            response: m.content,
                            done: !isStreamingThis,
                          },
                        ];

                  return (
                    <div key={m.id} className="space-y-5 animate-reveal-up">
                      {/* Cross-chat recalled episodic memory (runs once before step 1) */}
                      {m.trace?.memories && m.trace.memories.length > 0 && (
                        <ChainOfThought>
                          <ChainOfThoughtStep defaultOpen={false}>
                            <ChainOfThoughtTrigger
                              leftIcon={<DatabaseIcon className="size-3.5" />}
                            >
                              Recalled {m.trace.memories.length} scoped memory record(s)
                            </ChainOfThoughtTrigger>
                            <ChainOfThoughtContent>
                              {m.trace.memoryTelemetry?.map((t, i) => (
                                <ChainOfThoughtItem key={i}>{t}</ChainOfThoughtItem>
                              ))}
                            </ChainOfThoughtContent>
                          </ChainOfThoughtStep>
                        </ChainOfThought>
                      )}

                      {m.trace?.browserQueue && (
                        <QueueCard
                          label="waiting for BrowserOS neo"
                          items={[
                            {
                              id: "active-browser",
                              title: `Active: ${m.trace.browserQueue.activeOwner}`,
                              description: "Single-run browser mutex active",
                              status: "active",
                            },
                            {
                              id: "queued-self",
                              title: `This chat (Queue #${m.trace.browserQueue.position})`,
                              description: "Starts automatically when browser is free",
                              status: "pending",
                            },
                          ]}
                        />
                      )}

                      {/* INTERLEAVED CHRONOLOGICAL STEPS:
                          Thinking + Agentic Steps N -> Response N */}
                      {renderedSegments.map((seg, segIdx) => {
                        const isActiveSeg =
                          isStreamingThis &&
                          segIdx === renderedSegments.length - 1 &&
                          !seg.done;
                        const hasAgentic =
                          seg.searches.length > 0 ||
                          seg.toolCalls.length > 0 ||
                          seg.sandboxes.length > 0;

                        return (
                          <div key={`seg-${seg.step}-${segIdx}`} className="space-y-3">
                            {/* Thinking N */}
                            {(seg.reasoning || (isActiveSeg && !seg.response && !hasAgentic)) && (
                              <Reasoning isStreaming={isActiveSeg && !seg.response}>
                                <ReasoningTrigger>
                                  {isActiveSeg && !seg.response ? (
                                    <TextShimmer duration={2.2} spread={24}>
                                      Thinking (Step {seg.step})...
                                    </TextShimmer>
                                  ) : (
                                    `Show reasoning${renderedSegments.length > 1 ? ` · Step ${seg.step}` : ""}`
                                  )}
                                </ReasoningTrigger>
                                <ReasoningContent markdown>
                                  {seg.reasoning ||
                                    m.trace?.statusLog.at(-1) ||
                                    "Evaluating step..."}
                                </ReasoningContent>
                              </Reasoning>
                            )}

                            {/* Agentic Steps N (Searches + BrowserOS MCP + Sandbox) */}
                            {seg.searches.length > 0 && (
                              <ChainOfThought>
                                {seg.searches.map((s, sIdx) => (
                                  <ChainOfThoughtStep key={sIdx} defaultOpen={false}>
                                    <ChainOfThoughtTrigger
                                      leftIcon={<SearchIcon className="size-3.5" />}
                                    >
                                      Web search: {s.queries.join(" · ")}
                                      {s.sources ? ` (${s.sources.length} results)` : ""}
                                    </ChainOfThoughtTrigger>
                                    <ChainOfThoughtContent>
                                      {s.queries.map((q, qIdx) => (
                                        <ChainOfThoughtItem key={qIdx}>
                                          Query: {q}
                                        </ChainOfThoughtItem>
                                      ))}
                                    </ChainOfThoughtContent>
                                  </ChainOfThoughtStep>
                                ))}
                              </ChainOfThought>
                            )}

                            {seg.toolCalls.length > 0 && (
                              <div className="space-y-2">
                                {seg.toolCalls.map((tc) => (
                                  <Tool key={tc.callId} defaultOpen={false}>
                                    <ToolHeader
                                      title={tc.tool.replace(/^browseros__/, "browseros · ")}
                                      type={tc.tool}
                                      state={tc.state}
                                    />
                                    <ToolContent>
                                      {tc.input !== undefined && <ToolInput input={tc.input} />}
                                      {(tc.output || tc.errorText) && (
                                        <ToolOutput
                                          output={tc.output}
                                          errorText={tc.errorText}
                                        />
                                      )}
                                    </ToolContent>
                                  </Tool>
                                ))}
                              </div>
                            )}

                            {seg.sandboxes.length > 0 && (
                              <div className="space-y-3">
                                {seg.sandboxes.map((sb) => (
                                  <SandboxCard key={sb.callId} item={sb} />
                                ))}
                              </div>
                            )}

                            {/* Response N */}
                            {seg.response ? (
                              <MessageResponse citations={m.sources}>
                                {seg.response}
                              </MessageResponse>
                            ) : isActiveSeg && !seg.reasoning && !hasAgentic ? (
                              <div className="font-tech text-[12px] text-[var(--fg-secondary)] flex items-center gap-2 py-1">
                                <Loader2Icon className="size-3.5 animate-spin" />
                                <TextShimmer duration={2.4} spread={20}>
                                  {m.trace?.statusLog.at(-1) || "MineAI is thinking..."}
                                </TextShimmer>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}

                      {/* Memory Gate Footer */}
                      {m.trace?.memoryGate && (
                        <ChainOfThought>
                          <ChainOfThoughtStep defaultOpen={false}>
                            <ChainOfThoughtTrigger
                              leftIcon={<ShieldCheckIcon className="size-3.5" />}
                            >
                              {m.trace.memoryGate.storageAction === "consolidated"
                                ? `Consolidated memory (#${m.trace.memoryGate.consolidatedIntoId})`
                                : m.trace.memoryGate.should_store
                                  ? `Indexed to episodic memory (#${m.trace.memoryGate.consolidatedIntoId})`
                                  : "Skipped episodic indexing"}
                            </ChainOfThoughtTrigger>
                            <ChainOfThoughtContent>
                              <ChainOfThoughtItem>
                                {m.trace.memoryGate.reason}
                              </ChainOfThoughtItem>
                            </ChainOfThoughtContent>
                          </ChainOfThoughtStep>
                        </ChainOfThought>
                      )}

                      {m.artifacts && m.artifacts.length > 0 && activeSessionId && (
                        <div className="space-y-3 pt-1">
                          {m.artifacts.map((art) => (
                            <ArtifactCard
                              key={art.relativePath}
                              sessionId={activeSessionId}
                              artifact={art}
                            />
                          ))}
                        </div>
                      )}

                      {m.sources && m.sources.length > 0 && !isStreamingThis && (
                        <Sources>
                          <SourcesTrigger count={m.sources.length} />
                          <SourcesContent>
                            {m.sources.map((src, sIdx) => (
                              <Source
                                key={sIdx}
                                href={src.url}
                                title={src.title}
                                number={src.number}
                              />
                            ))}
                          </SourcesContent>
                        </Sources>
                      )}

                      {m.content && !isStreamingThis && (
                        <div className="flex items-center gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => handleCopy(m.id, m.content)}
                            className="inline-flex items-center gap-1.5 font-tech text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                            title="Copy response"
                          >
                            {copiedId === m.id ? (
                              <>
                                <CheckIcon className="size-3.5 text-[var(--fg-primary)]" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <CopyIcon className="size-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              const prevUser = messages[index - 1];
                              if (prevUser?.role === "user") {
                                executeTurn(prevUser.content, m.id);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 font-tech text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] disabled:opacity-40 cursor-pointer"
                            title="Retry"
                          >
                            <RefreshCwIcon className="size-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {sessionRuns
                  .filter(
                    (run) =>
                      !activeSessionId || run.sessionId === activeSessionId
                  )
                  .slice(0, 4)
                  .map((run) => (
                    <PlaybookLiveRunCard
                      key={run.id}
                      run={run}
                      onResume={async (payload) => {
                        try {
                          const res = await daemonApi.resumeRun(run.id, payload);
                          setSessionRuns((prev) =>
                            upsertSessionRun(prev, res.run)
                          );
                        } catch (err: unknown) {
                          showToast(
                            err instanceof Error
                              ? err.message
                              : "Unable to resume playbook"
                          );
                        }
                      }}
                      onStop={async () => {
                        try {
                          const res = await daemonApi.stopRun(run.id);
                          setSessionRuns((prev) =>
                            upsertSessionRun(prev, res.run)
                          );
                        } catch (err: unknown) {
                          showToast(
                            err instanceof Error
                              ? err.message
                              : "Unable to stop playbook"
                          );
                        }
                      }}
                    />
                  ))}

                {pendingPlaybookLaunch && (
                  <PlaybookLaunchCard
                    playbook={pendingPlaybookLaunch}
                    onStart={(values) =>
                      handleStartPlaybookRun(pendingPlaybookLaunch, values)
                    }
                    onEdit={() => {
                      setEditingPlaybookId(pendingPlaybookLaunch.id);
                      setShowPlaybooks(true);
                    }}
                    onCancel={() => setPendingPlaybookLaunch(null)}
                  />
                )}

                <div ref={threadEndRef} />
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>

            <footer className="sticky bottom-0 z-20 bg-[var(--bg-canvas)]/90 backdrop-blur-md pt-2 pb-6 px-4">
              <div className="max-w-[720px] mx-auto">{renderPromptBox()}</div>
            </footer>
          </>
        )}
      </div>

      {/* Subtle Toast */}
      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 rounded-full border border-[var(--border-strong)] bg-[var(--bg-popover)] px-4 py-2 font-tech text-[11px] text-[var(--fg-primary)] shadow-2xl animate-reveal-up">
          {toastMsg}
        </div>
      )}

      {/* Modals */}
      <SettingsModal
        open={showSettings}
        onOpenChange={setShowSettings}
        profiles={profiles}
        onProfilesChanged={(next) => {
          setProfiles(next);
          const act = next.find((p) => p.isActive) || next[0];
          if (act && act.models.length > 0 && !act.models.some((m) => m.id === selectedModelId)) {
            setSelectedModelId(act.models[0].id);
          }
        }}
        onSettingsSaved={() => {
          daemonApi
            .getBrowserOsStatus(true)
            .then(setBrowserOsStatus)
            .catch(() => {});
        }}
      />

      <MemoryModal
        open={showMemory}
        onOpenChange={setShowMemory}
        rows={memoryRows}
        onRowsChanged={setMemoryRows}
      />

      <VaultModal
        open={showVault}
        onOpenChange={setShowVault}
        files={vaultFiles}
        selectedFileIds={activeVaultFileIds}
        activeProject={activeProject}
        onToggleFile={handleToggleVaultFile}
        onFilesChanged={setVaultFiles}
        onProjectsChanged={setProjects}
        onSessionsChanged={setSessions}
      />

      <WorkspaceModal
        open={showWorkspace}
        onOpenChange={setShowWorkspace}
        sessionId={activeSessionId}
      />

      <PlaybookModal
        open={showPlaybooks}
        onOpenChange={setShowPlaybooks}
        playbooks={playbooks}
        initialEditId={editingPlaybookId}
        activeModelId={selectedModelId}
        activeProfileId={activeProfile?.id}
        onPlaybooksChanged={setPlaybooks}
        onRequestRunInChat={(playbook) =>
          setPendingPlaybookLaunch(playbook)
        }
      />
    </div>
  );
}