"use client";

import React, { useEffect, useState } from "react";
import {
  CheckIcon,
  EyeIcon,
  FilmIcon,
  Loader2Icon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  EnvironmentVariableRow,
  EnvironmentVariables,
  EnvironmentVariablesHeader,
} from "@/components/ai-elements/environment-variables";
import {
  daemonApi,
  normalizeEndpointPreview,
  type AppSettings,
  type ModelEntry,
  type ProviderProfile,
  type RuntimeProbe,
} from "@/lib/daemon-client";
import { cn } from "@/lib/utils";

function guessModel(id: string): ModelEntry {
  const lower = id.toLowerCase();
  const isUtility =
    /(embed|rerank|whisper|tts|asr|guard|moderation|bge-|e5-|minilm)/.test(lower);
  const visionImg =
    !isUtility &&
    /(-vl\b|\bvl\b|vision|multimodal|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|gemini|pixtral|llava|qwen2\.5-vl|qwen3-vl)/.test(
      lower
    );
  const visionVid =
    !isUtility && /(gemini|cosmos|qwen2\.5-vl|qwen3-vl|-vl-120b)/.test(lower);
  return { id, visionImg, visionVid, pinned: false, isUtility };
}

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  profiles: ProviderProfile[];
  onProfilesChanged: (profiles: ProviderProfile[]) => void;
  onSettingsSaved: (settings: AppSettings) => void;
}

export function SettingsModal(props: SettingsModalProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <SettingsModalBody {...props} /> : null}
    </Dialog>
  );
}

function SettingsModalBody({
  onOpenChange,
  profiles,
  onProfilesChanged,
  onSettingsSaved,
}: SettingsModalProps) {
  const initialProfile =
    profiles.find((p) => p.isActive) || profiles[0] || null;

  const [tab, setTab] = useState<"providers" | "workspace">("providers");
  const [selectedId, setSelectedId] = useState<string | "new">(
    initialProfile ? initialProfile.id : "new"
  );

  // Provider editor fields initialized directly from the active profile
  const [name, setName] = useState(initialProfile?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(
    initialProfile?.baseUrl ?? "https://integrate.api.nvidia.com/v1"
  );
  const [apiKeysCsv, setApiKeysCsv] = useState("");
  const [maxRpm, setMaxRpm] = useState<number>(initialProfile?.maxRpm ?? 40);
  const [useModelsEndpoint, setUseModelsEndpoint] = useState(
    initialProfile?.useModelsEndpoint ?? false
  );
  const [models, setModels] = useState<ModelEntry[]>(
    initialProfile?.models ?? []
  );
  const [modelsCsv, setModelsCsv] = useState(
    initialProfile ? initialProfile.models.map((m) => m.id).join(", ") : ""
  );
  const [revealedKeys, setRevealedKeys] = useState<string[] | null>(null);

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [runtimeProbe, setRuntimeProbe] = useState<RuntimeProbe | null>(null);
  const [bootstrappingVenv, setBootstrappingVenv] = useState(false);

  // Workspace / BrowserOS fields
  const [browserosMcpUrl, setBrowserosMcpUrl] = useState(
    "http://127.0.0.1:9200/mcp"
  );
  const [browserosExePath, setBrowserosExePath] = useState("");

  const loadProfileIntoForm = (p: ProviderProfile | null) => {
    setStatusMsg(null);
    setRevealedKeys(null);
    if (!p) {
      setSelectedId("new");
      setName("");
      setBaseUrl("https://integrate.api.nvidia.com/v1");
      setApiKeysCsv("");
      setMaxRpm(40);
      setUseModelsEndpoint(false);
      setModelsCsv("");
      setModels([]);
      return;
    }
    setSelectedId(p.id);
    setName(p.name);
    setBaseUrl(p.baseUrl);
    setApiKeysCsv(""); // Leave blank unless user wants to replace stored keys
    setMaxRpm(p.maxRpm);
    setUseModelsEndpoint(p.useModelsEndpoint);
    setModels(p.models);
    setModelsCsv(p.models.map((m) => m.id).join(", "));
  };

  useEffect(() => {
    let cancelled = false;
    daemonApi
      .getSettings()
      .then((s) => {
        if (!cancelled) {
          setBrowserosMcpUrl(s.browserosMcpUrl);
          setBrowserosExePath(s.browserosExePath);
        }
      })
      .catch(() => {});
    daemonApi
      .probeRuntime()
      .then((p) => {
        if (!cancelled) setRuntimeProbe(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedProfile =
    selectedId === "new"
      ? null
      : profiles.find((p) => p.id === selectedId) || null;

  const preview = normalizeEndpointPreview(baseUrl);
  const effectiveRpm = Math.max(1, Math.floor(maxRpm || 40) - 2);

  const handleModelsCsvChange = (val: string) => {
    setModelsCsv(val);
    const existingMap = new Map(models.map((m) => [m.id, m]));
    const parsedIds = Array.from(
      new Set(
        val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    setModels(parsedIds.map((id) => existingMap.get(id) ?? guessModel(id)));
  };

  const toggleModelFlag = (
    modelId: string,
    key: "visionImg" | "visionVid" | "pinned"
  ) => {
    setModels((prev) =>
      prev.map((m) => (m.id === modelId ? { ...m, [key]: !m[key] } : m))
    );
  };

  const handleRevealStoredKeys = async (show: boolean) => {
    if (!show || !selectedProfile) {
      setRevealedKeys(null);
      return;
    }
    try {
      const res = await daemonApi.listProviders(true);
      const found = res.profiles.find((p) => p.id === selectedProfile.id);
      setRevealedKeys(found?.apiKeysRaw || null);
    } catch {
      setRevealedKeys(null);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      const firstManualKey = apiKeysCsv
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean)[0];
      const res = await daemonApi.testProvider({
        baseUrl,
        apiKey: firstManualKey || undefined,
        profileId: selectedProfile?.id,
        testModel: models[0]?.id,
      });
      setStatusMsg({ ok: res.ok, text: res.detail });
    } catch (err: unknown) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Test failed",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setStatusMsg(null);
    try {
      const firstManualKey = apiKeysCsv
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean)[0];
      const res = await daemonApi.fetchRemoteModels({
        baseUrl,
        apiKey: firstManualKey || undefined,
        profileId: selectedProfile?.id,
      });
      if (!res.ok) {
        setStatusMsg({ ok: false, text: res.error || "Failed to fetch /models" });
      } else {
        setModels(res.models);
        setStatusMsg({
          ok: true,
          text: `Loaded ${res.models.length} model(s) in ${res.latencyMs}ms`,
        });
      }
    } catch (err: unknown) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Fetch failed",
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !baseUrl.trim()) {
      setStatusMsg({ ok: false, text: "Profile name and endpoint are required." });
      return;
    }
    if (selectedId === "new" && !apiKeysCsv.trim()) {
      setStatusMsg({ ok: false, text: "Provide at least one API key." });
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await daemonApi.saveProvider({
        id: selectedId === "new" ? undefined : selectedId,
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        ...(apiKeysCsv.trim() ? { apiKeysCsv: apiKeysCsv.trim() } : {}),
        maxRpm: Math.max(3, Math.floor(maxRpm || 40)),
        useModelsEndpoint,
        models,
        setActive: true,
      });
      onProfilesChanged(res.profiles);
      loadProfileIntoForm(res.profile);
      setStatusMsg({
        ok: true,
        text: `Saved & activated "${res.profile.name}" (${res.profile.effectiveRpm} RPM cap/key)`,
      });
    } catch (err: unknown) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (id: string) => {
    const res = await daemonApi.activateProvider(id);
    onProfilesChanged(res.profiles);
    loadProfileIntoForm(res.profile);
  };

  const handleDeleteProfile = async (id: string) => {
    const res = await daemonApi.deleteProvider(id);
    onProfilesChanged(res.profiles);
    loadProfileIntoForm(res.profiles[0] || null);
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await daemonApi.patchSettings({
        browserosMcpUrl,
        browserosExePath,
      });
      onSettingsSaved(saved);
      setStatusMsg({ ok: true, text: "Workspace settings saved." });
    } catch (err: unknown) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to save settings",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-w-4xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <h2 className="font-editorial text-2xl text-[var(--fg-primary)]">
              Settings
            </h2>
            <div className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 font-tech text-[10px]">
              <button
                type="button"
                onClick={() => {
                  setTab("providers");
                  setStatusMsg(null);
                }}
                className={cn(
                  "rounded-full px-3 py-1 transition-colors cursor-pointer",
                  tab === "providers"
                    ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                )}
              >
                AI PROVIDERS
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("workspace");
                  setStatusMsg(null);
                }}
                className={cn(
                  "rounded-full px-3 py-1 transition-colors cursor-pointer",
                  tab === "workspace"
                    ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] font-medium"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                )}
              >
                BROWSEROS & RUNTIME
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="p-1.5 text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {/* Body */}
        {tab === "providers" ? (
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)] overflow-hidden">
            {/* Saved Profiles Rail */}
            <div className="border-b md:border-b-0 md:border-r border-[var(--border-hairline)] p-3 space-y-2 overflow-y-auto bg-[var(--bg-canvas)]/40">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => loadProfileIntoForm(null)}
                className="w-full justify-start"
              >
                <PlusIcon className="size-3.5" />
                <span>New Profile</span>
              </Button>

              <div className="space-y-1 pt-1">
                {profiles.map((p) => {
                  const selected = p.id === selectedId;
                  return (
                    <div
                      key={p.id}
                      onClick={() => loadProfileIntoForm(p)}
                      className={cn(
                        "group rounded-xl border px-3 py-2 cursor-pointer transition-colors",
                        selected
                          ? "border-[var(--border-strong)] bg-[var(--bg-pill)]"
                          : "border-transparent hover:bg-[var(--bg-pill)]/60"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--fg-primary)] truncate">
                          {p.name}
                        </span>
                        {p.isActive && (
                          <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" />
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-tech text-[10px] text-[var(--fg-muted)]">
                        <span>
                          {p.apiKeyCount} key{p.apiKeyCount === 1 ? "" : "s"} ·{" "}
                          {p.effectiveRpm} RPM
                        </span>
                        <div className="hidden group-hover:flex items-center gap-1">
                          {!p.isActive && (
                            <button
                              type="button"
                              title="Set Active"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleActivate(p.id);
                              }}
                              className="text-[var(--fg-primary)] hover:underline cursor-pointer"
                            >
                              USE
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete Profile"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteProfile(p.id);
                            }}
                            className="text-[var(--fg-muted)] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2Icon className="size-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Profile Form */}
            <form
              onSubmit={handleSaveProvider}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1.5">
                  <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                    Profile Name
                  </span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. NVIDIA NIM / Local Proxy"
                    className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                    Max RPM per Key (Locked to X - 2)
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={3}
                      max={10000}
                      value={maxRpm}
                      onChange={(e) => setMaxRpm(Number(e.target.value))}
                      className="w-28 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <span className="font-tech text-[11px] text-[var(--fg-secondary)]">
                      Active cap: <strong className="text-[var(--fg-primary)]">{effectiveRpm} RPM</strong> / 60s
                    </span>
                  </div>
                </label>
              </div>

              {/* 1. Provider Endpoint */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                    1. Provider Endpoint
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!baseUrl.trim() || testing}
                    onClick={handleTestConnection}
                  >
                    {testing ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : (
                      <ZapIcon className="size-3" />
                    )}
                    <span>Test Connection</span>
                  </Button>
                </div>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://integrate.api.nvidia.com/v1"
                  className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {preview.baseUrl && (
                  <div className="font-tech text-[10px] text-[var(--fg-muted)] truncate">
                    POST {preview.chatUrl} · GET {preview.modelsUrl}
                  </div>
                )}
              </div>

              {/* 2. Model IDs (CSV or /models toggle) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                    2. Model IDs (CSV)
                  </span>
                  <div className="flex items-center gap-2.5">
                    <span className="font-tech text-[10px] text-[var(--fg-secondary)]">
                      Use /models endpoint
                    </span>
                    <Switch
                      checked={useModelsEndpoint}
                      onCheckedChange={setUseModelsEndpoint}
                    />
                    {useModelsEndpoint && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!baseUrl.trim() || fetchingModels}
                        onClick={handleFetchModels}
                      >
                        {fetchingModels ? (
                          <Loader2Icon className="size-3 animate-spin" />
                        ) : (
                          <RefreshCwIcon className="size-3" />
                        )}
                        <span>Fetch /models</span>
                      </Button>
                    )}
                  </div>
                </div>

                <input
                  disabled={useModelsEndpoint}
                  value={modelsCsv}
                  onChange={(e) => handleModelsCsvChange(e.target.value)}
                  placeholder={
                    useModelsEndpoint
                      ? "Disabled while /models discovery is enabled — click Fetch /models"
                      : "poolside/laguna-xs-2.1, nvidia/nemotron-3.5-super-vl-120b-a12b"
                  }
                  className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] disabled:opacity-45 focus:border-[var(--border-strong)] focus:outline-none"
                />

                {/* Parsed Model Capability Matrix (IMG / VID / PIN) */}
                {models.length > 0 && (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] max-h-44 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                    {models.slice(0, 80).map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 font-tech text-[11px]"
                      >
                        <span className="truncate text-[var(--fg-primary)]">
                          {m.id}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleModelFlag(m.id, "visionImg")}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] border transition-colors cursor-pointer",
                              m.visionImg
                                ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] border-[var(--fg-primary)]"
                                : "text-[var(--fg-muted)] border-[var(--border-hairline)] hover:text-[var(--fg-primary)]"
                            )}
                          >
                            <EyeIcon className="size-2.5" />
                            IMG
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleModelFlag(m.id, "visionVid")}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] border transition-colors cursor-pointer",
                              m.visionVid
                                ? "bg-[var(--fg-primary)] text-[var(--bg-canvas)] border-[var(--fg-primary)]"
                                : "text-[var(--fg-muted)] border-[var(--border-hairline)] hover:text-[var(--fg-primary)]"
                            )}
                          >
                            <FilmIcon className="size-2.5" />
                            VID
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleModelFlag(m.id, "pinned")}
                            title="Pin to top of model picker"
                            className={cn(
                              "p-1 rounded-full transition-colors cursor-pointer",
                              m.pinned
                                ? "text-[var(--fg-primary)]"
                                : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                            )}
                          >
                            <PinIcon className="size-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. API Keys (CSV) + Encrypted Stored Keys Inspector */}
              <div className="space-y-2">
                <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                  3. API Keys (CSV — Encrypted Locally with AES-256-GCM)
                </span>
                <textarea
                  rows={2}
                  value={apiKeysCsv}
                  onChange={(e) => setApiKeysCsv(e.target.value)}
                  placeholder={
                    selectedProfile
                      ? "Leave blank to keep existing encrypted key(s), or paste new CSV keys to replace..."
                      : "nvapi-key-1, nvapi-key-2"
                  }
                  className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />

                {selectedProfile && selectedProfile.apiKeysMasked.length > 0 && (
                  <EnvironmentVariables onToggleReveal={handleRevealStoredKeys}>
                    <EnvironmentVariablesHeader
                      title={`Stored Keys (${selectedProfile.apiKeyCount})`}
                    />
                    {selectedProfile.apiKeysMasked.map((masked, idx) => (
                      <EnvironmentVariableRow
                        key={idx}
                        name={`KEY_${String(idx + 1).padStart(2, "0")}`}
                        maskedValue={masked}
                        rawValue={revealedKeys?.[idx]}
                      />
                    ))}
                  </EnvironmentVariables>
                )}
              </div>

              {statusMsg && (
                <div
                  className={cn(
                    "rounded-xl border px-3 py-2 font-tech text-[11px]",
                    statusMsg.ok
                      ? "border-[var(--border-strong)] bg-[var(--bg-pill)] text-[var(--fg-primary)]"
                      : "border-red-500/30 bg-red-500/10 text-red-400"
                  )}
                >
                  {statusMsg.text}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => onOpenChange(false)}
                >
                  Close
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  ) : (
                    <CheckIcon className="size-3.5" />
                  )}
                  <span>Save & Activate</span>
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <form onSubmit={handleSaveWorkspace} className="p-5 space-y-4 overflow-y-auto">
            <label className="block space-y-1.5">
              <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                BrowserOS neo Streamable HTTP MCP Endpoint
              </span>
              <input
                value={browserosMcpUrl}
                onChange={(e) => setBrowserosMcpUrl(e.target.value)}
                placeholder="http://127.0.0.1:9200/mcp"
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                BrowserOS Windows Executable Path (Optional — for Open BrowserOS button)
              </span>
              <input
                value={browserosExePath}
                onChange={(e) => setBrowserosExePath(e.target.value)}
                placeholder="C:\Users\<you>\AppData\Local\BrowserOS\BrowserOS.exe"
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-tech text-xs text-[var(--fg-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </label>

            {/* Windows 11 Host-Native Sandbox Dependency Probe */}
            <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-tech text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
                  Local Sandbox Runtime Probe ({runtimeProbe?.platform || "detecting..."})
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={bootstrappingVenv}
                    onClick={async () => {
                      setBootstrappingVenv(true);
                      setStatusMsg(null);
                      try {
                        const res = await daemonApi.bootstrapVenv();
                        setRuntimeProbe(res.probe);
                        setStatusMsg({
                          ok: res.ok,
                          text: res.ok
                            ? "Sandbox Python .venv + PyMuPDF ready."
                            : res.output.slice(-220),
                        });
                      } catch (err: unknown) {
                        setStatusMsg({
                          ok: false,
                          text: err instanceof Error ? err.message : "Bootstrap failed",
                        });
                      } finally {
                        setBootstrappingVenv(false);
                      }
                    }}
                  >
                    {bootstrappingVenv ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : (
                      <ZapIcon className="size-3" />
                    )}
                    <span>Bootstrap Python .venv</span>
                  </Button>
                </div>
              </div>

              {runtimeProbe && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] divide-y divide-[var(--border-hairline)] font-tech text-[11px]">
                  {runtimeProbe.tools.map((t) => (
                    <div
                      key={t.name}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`size-1.5 rounded-full ${
                            t.available ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                        <span className="text-[var(--fg-primary)] font-medium">
                          {t.name}
                        </span>
                      </div>
                      <span className="text-[10px] text-[var(--fg-muted)] truncate max-w-[360px]">
                        {t.available ? t.version : t.installHint}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {statusMsg && (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2 font-tech text-[11px]",
                  statusMsg.ok
                    ? "border-[var(--border-strong)] bg-[var(--bg-pill)] text-[var(--fg-primary)]"
                    : "border-red-500/30 bg-red-500/10 text-red-400"
                )}
              >
                {statusMsg.text}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
              <Button type="submit" disabled={busy}>
                <CheckIcon className="size-3.5" />
                <span>Save Runtime Settings</span>
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
  );
}