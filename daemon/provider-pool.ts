import crypto from "crypto";
import OpenAI from "openai";
import { decryptSecret, encryptSecret, maskApiKey } from "./crypto";
import { db, inferModelCapabilities } from "./db";
import type {
  ModelEntry,
  ProviderProfileDTO,
  ProviderProfileRow,
} from "./types";

const WINDOW_MS = 60_000;

export function normalizeBaseUrl(rawUrl: string): {
  baseUrl: string;
  chatCompletionsUrl: string;
  modelsUrl: string;
} {
  let cleaned = rawUrl.trim().replace(/\/+$/, "");
  // Automatically strip /chat/completions if the user pasted the full endpoint
  cleaned = cleaned.replace(/\/chat\/completions$/i, "").replace(/\/+$/, "");

  return {
    baseUrl: cleaned,
    chatCompletionsUrl: `${cleaned}/chat/completions`,
    modelsUrl: `${cleaned}/models`,
  };
}

export function effectiveRpmLimit(maxRpm: number): number {
  const safeMax = Number.isFinite(maxRpm) ? Math.floor(maxRpm) : 40;
  return Math.max(1, safeMax - 2);
}

interface KeyBucket {
  fingerprint: string;
  apiKey: string;
  baseUrl: string;
  client: OpenAI;
  timestamps: number[];
}

interface QueueWaiter {
  priority: "high" | "normal";
  resolve: () => void;
}

class DynamicProviderPool {
  private buckets = new Map<string, KeyBucket>();
  private roundRobinCursor = new Map<string, number>();
  private waiters = new Map<string, QueueWaiter[]>();

  private getOrCreateBucket(baseUrl: string, apiKey: string): KeyBucket {
    const fingerprint = crypto
      .createHash("sha256")
      .update(`${baseUrl}::${apiKey}`)
      .digest("hex");

    let bucket = this.buckets.get(fingerprint);
    if (!bucket) {
      bucket = {
        fingerprint,
        apiKey,
        baseUrl,
        client: new OpenAI({ apiKey, baseURL: baseUrl }),
        timestamps: [],
      };
      this.buckets.set(fingerprint, bucket);
    }
    return bucket;
  }

  private prune(bucket: KeyBucket, now: number) {
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < WINDOW_MS);
  }

  private async waitTurn(
    poolKey: string,
    waitMs: number,
    priority: "high" | "normal"
  ): Promise<void> {
    return new Promise((resolve) => {
      const list = this.waiters.get(poolKey) || [];
      const waiter: QueueWaiter = { priority, resolve };
      if (priority === "high") {
        const firstNormalIdx = list.findIndex((w) => w.priority === "normal");
        if (firstNormalIdx === -1) list.push(waiter);
        else list.splice(firstNormalIdx, 0, waiter);
      } else {
        list.push(waiter);
      }
      this.waiters.set(poolKey, list);

      setTimeout(() => {
        const current = this.waiters.get(poolKey) || [];
        const next = current.shift();
        if (next) next.resolve();
        else resolve();
      }, waitMs);
    });
  }

  /**
   * Acquires an OpenAI-compatible client from the given (or active) profile,
   * strictly enforcing `max(1, maxRpm - 2)` per key over a fixed 60-second sliding window.
   */
  async acquireClient(options: {
    profileId?: string;
    priority?: "high" | "normal";
    signal?: AbortSignal;
  } = {}): Promise<{
    client: OpenAI;
    profile: ProviderProfileDTO;
    rpmUsed: number;
    rpmLimit: number;
    keyIndex: number;
  }> {
    const row = options.profileId
      ? (db
          .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
          .get(options.profileId) as ProviderProfileRow | undefined)
      : (db
          .prepare(
            `SELECT * FROM provider_profiles WHERE is_active = 1 LIMIT 1`
          )
          .get() as ProviderProfileRow | undefined);

    if (!row) {
      throw new Error(
        "No active AI Provider Profile configured. Open Settings to add your endpoint, model IDs, and API key(s)."
      );
    }

    const keys = parseEncryptedKeys(row.api_keys_enc);
    if (keys.length === 0) {
      throw new Error(
        `Provider profile "${row.name}" has no API keys configured.`
      );
    }

    const { baseUrl } = normalizeBaseUrl(row.base_url);
    const rpmLimit = effectiveRpmLimit(row.max_rpm);
    const keyBuckets = keys.map((k) => this.getOrCreateBucket(baseUrl, k));
    const poolKey = `${row.id}:${baseUrl}`;
    const priority = options.priority || "high";

    while (true) {
      if (options.signal?.aborted) {
        throw new Error("Request aborted");
      }

      const now = Date.now();
      const startCursor = this.roundRobinCursor.get(poolKey) || 0;

      for (let i = 0; i < keyBuckets.length; i++) {
        const idx = (startCursor + i) % keyBuckets.length;
        const bucket = keyBuckets[idx];
        this.prune(bucket, now);

        if (bucket.timestamps.length < rpmLimit) {
          bucket.timestamps.push(now);
          this.roundRobinCursor.set(poolKey, (idx + 1) % keyBuckets.length);
          return {
            client: bucket.client,
            profile: rowToDTO(row, false),
            rpmUsed: bucket.timestamps.length,
            rpmLimit,
            keyIndex: idx + 1,
          };
        }
      }

      const earliestRelease = Math.min(
        ...keyBuckets.map((b) => (b.timestamps[0] || now) + WINDOW_MS - now)
      );
      const waitMs = Math.max(250, earliestRelease + 50);
      await this.waitTurn(poolKey, waitMs, priority);
    }
  }
}

export const providerPool = new DynamicProviderPool();

function parseEncryptedKeys(enc: string): string[] {
  if (!enc) return [];
  const raw = decryptSecret(enc);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((k) => String(k).trim()).filter(Boolean);
    }
  } catch {
    return raw
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
  }
  return [];
}

export function rowToDTO(
  row: ProviderProfileRow,
  revealKeys = false
): ProviderProfileDTO {
  const rawKeys = parseEncryptedKeys(row.api_keys_enc);
  let models: ModelEntry[] = [];
  try {
    models = JSON.parse(row.models_json || "[]") as ModelEntry[];
  } catch {
    models = [];
  }

  return {
    id: row.id,
    name: row.name,
    baseUrl: normalizeBaseUrl(row.base_url).baseUrl,
    apiKeysMasked: rawKeys.map(maskApiKey),
    apiKeyCount: rawKeys.length,
    ...(revealKeys ? { apiKeysRaw: rawKeys } : {}),
    maxRpm: row.max_rpm,
    effectiveRpm: effectiveRpmLimit(row.max_rpm),
    useModelsEndpoint: Boolean(row.use_models_endpoint),
    models,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listProviderProfiles(revealKeys = false): ProviderProfileDTO[] {
  const rows = db
    .prepare(
      `SELECT * FROM provider_profiles ORDER BY is_active DESC, updated_at DESC`
    )
    .all() as ProviderProfileRow[];
  return rows.map((r) => rowToDTO(r, revealKeys));
}

export function getActiveProviderProfile(): ProviderProfileDTO | null {
  const row = db
    .prepare(`SELECT * FROM provider_profiles WHERE is_active = 1 LIMIT 1`)
    .get() as ProviderProfileRow | undefined;
  return row ? rowToDTO(row, false) : null;
}

export function upsertProviderProfile(input: {
  id?: string;
  name: string;
  baseUrl: string;
  apiKeysCsv?: string;
  maxRpm?: number;
  useModelsEndpoint?: boolean;
  models?: ModelEntry[];
  modelsCsv?: string;
  setActive?: boolean;
}): ProviderProfileDTO {
  const now = new Date().toISOString();
  const { baseUrl } = normalizeBaseUrl(input.baseUrl);
  const maxRpm = Math.max(3, Math.floor(input.maxRpm ?? 40));

  const existing = input.id
    ? (db
        .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
        .get(input.id) as ProviderProfileRow | undefined)
    : undefined;

  // Preserve existing encrypted keys if caller omitted apiKeysCsv during metadata-only edit
  let apiKeysEnc = existing?.api_keys_enc || "";
  if (typeof input.apiKeysCsv === "string") {
    const parsedKeys = input.apiKeysCsv
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    apiKeysEnc = encryptSecret(JSON.stringify(parsedKeys));
  }

  let models: ModelEntry[] = [];
  if (Array.isArray(input.models)) {
    models = input.models;
  } else if (typeof input.modelsCsv === "string") {
    const existingMap = new Map<string, ModelEntry>();
    if (existing) {
      try {
        for (const m of JSON.parse(existing.models_json || "[]") as ModelEntry[]) {
          existingMap.set(m.id, m);
        }
      } catch {
        // ignore
      }
    }
    const ids = Array.from(
      new Set(
        input.modelsCsv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    models = ids.map((id) => existingMap.get(id) ?? inferModelCapabilities(id));
  } else if (existing) {
    models = JSON.parse(existing.models_json || "[]") as ModelEntry[];
  }

  const profileId = existing ? existing.id : crypto.randomUUID();
  const shouldActivate =
    input.setActive === true ||
    (!existing &&
      (
        db.prepare(`SELECT COUNT(*) as c FROM provider_profiles`).get() as {
          c: number;
        }
      ).c === 0);

  const tx = db.transaction(() => {
    if (shouldActivate) {
      db.prepare(`UPDATE provider_profiles SET is_active = 0`).run();
    }

    if (existing) {
      db.prepare(
        `UPDATE provider_profiles
         SET name = ?, base_url = ?, api_keys_enc = ?, max_rpm = ?,
             use_models_endpoint = ?, models_json = ?,
             is_active = CASE WHEN ? = 1 THEN 1 ELSE is_active END,
             updated_at = ?
         WHERE id = ?`
      ).run(
        input.name.trim(),
        baseUrl,
        apiKeysEnc,
        maxRpm,
        input.useModelsEndpoint ? 1 : 0,
        JSON.stringify(models),
        shouldActivate ? 1 : 0,
        now,
        profileId
      );
    } else {
      db.prepare(
        `INSERT INTO provider_profiles
          (id, name, base_url, api_keys_enc, max_rpm, use_models_endpoint, models_json, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        profileId,
        input.name.trim(),
        baseUrl,
        apiKeysEnc,
        maxRpm,
        input.useModelsEndpoint ? 1 : 0,
        JSON.stringify(models),
        shouldActivate ? 1 : 0,
        now,
        now
      );
    }
  });

  tx();

  const saved = db
    .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
    .get(profileId) as ProviderProfileRow;
  return rowToDTO(saved, false);
}

export function activateProviderProfile(id: string): ProviderProfileDTO | null {
  const existing = db
    .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
    .get(id) as ProviderProfileRow | undefined;
  if (!existing) return null;

  const tx = db.transaction(() => {
    db.prepare(`UPDATE provider_profiles SET is_active = 0`).run();
    db.prepare(
      `UPDATE provider_profiles SET is_active = 1, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), id);
  });
  tx();

  const updated = db
    .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
    .get(id) as ProviderProfileRow;
  return rowToDTO(updated, false);
}

export function deleteProviderProfile(id: string): void {
  const wasActive = db
    .prepare(`SELECT is_active FROM provider_profiles WHERE id = ?`)
    .get(id) as { is_active: number } | undefined;

  db.prepare(`DELETE FROM provider_profiles WHERE id = ?`).run(id);

  if (wasActive?.is_active) {
    const fallback = db
      .prepare(
        `SELECT id FROM provider_profiles ORDER BY updated_at DESC LIMIT 1`
      )
      .get() as { id: string } | undefined;
    if (fallback) {
      db.prepare(`UPDATE provider_profiles SET is_active = 1 WHERE id = ?`).run(
        fallback.id
      );
    }
  }
}

/**
 * Fetches `/models` from an OpenAI-compatible provider endpoint, preserving any
 * previously customized IMG/VID/pinned flags on matching model IDs.
 */
export async function fetchRemoteModels(params: {
  baseUrl: string;
  apiKey?: string;
  profileId?: string;
}): Promise<{
  ok: boolean;
  models: ModelEntry[];
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  let apiKey = params.apiKey?.trim() || "";
  const existingModels = new Map<string, ModelEntry>();

  if (params.profileId) {
    const row = db
      .prepare(`SELECT * FROM provider_profiles WHERE id = ?`)
      .get(params.profileId) as ProviderProfileRow | undefined;
    if (row) {
      if (!apiKey) {
        apiKey = parseEncryptedKeys(row.api_keys_enc)[0] || "";
      }
      try {
        for (const m of JSON.parse(row.models_json || "[]") as ModelEntry[]) {
          existingModels.set(m.id, m);
        }
      } catch {
        // ignore
      }
    }
  }

  const { modelsUrl } = normalizeBaseUrl(params.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

    const res = await fetch(modelsUrl, { headers, signal: controller.signal });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      return {
        ok: false,
        models: [],
        latencyMs,
        error: `HTTP ${res.status} from ${modelsUrl}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`,
      };
    }

    const json = (await res.json()) as {
      data?: { id?: string }[];
      models?: { id?: string; name?: string }[];
    };

    const rawList = Array.isArray(json.data)
      ? json.data.map((x) => x.id).filter((id): id is string => Boolean(id))
      : Array.isArray(json.models)
        ? json.models
            .map((x) => x.id || x.name)
            .filter((id): id is string => Boolean(id))
        : [];

    const uniqueIds = Array.from(new Set(rawList)).sort((a, b) =>
      a.localeCompare(b)
    );

    const models = uniqueIds.map(
      (id) => existingModels.get(id) ?? inferModelCapabilities(id)
    );

    // Persist refreshed models if linked to a saved profile
    if (params.profileId && models.length > 0) {
      db.prepare(
        `UPDATE provider_profiles SET models_json = ?, updated_at = ? WHERE id = ?`
      ).run(JSON.stringify(models), new Date().toISOString(), params.profileId);
    }

    return { ok: true, models, latencyMs };
  } catch (err: unknown) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : "Connection failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tests provider connectivity: tries GET /models first, and falls back to a tiny
 * chat completion probe if the provider doesn't expose /models.
 */
export async function testProviderConnection(params: {
  baseUrl: string;
  apiKey?: string;
  profileId?: string;
  testModel?: string;
}): Promise<{
  ok: boolean;
  latencyMs: number;
  modelsCount?: number;
  detail: string;
}> {
  const modelsProbe = await fetchRemoteModels(params);
  if (modelsProbe.ok) {
    return {
      ok: true,
      latencyMs: modelsProbe.latencyMs,
      modelsCount: modelsProbe.models.length,
      detail: `Connected (${modelsProbe.latencyMs}ms) · Discovered ${modelsProbe.models.length} model(s)`,
    };
  }

  // Fallback: probe /chat/completions if a testModel was provided
  if (params.testModel) {
    let apiKey = params.apiKey?.trim() || "";
    if (!apiKey && params.profileId) {
      const row = db
        .prepare(`SELECT api_keys_enc FROM provider_profiles WHERE id = ?`)
        .get(params.profileId) as { api_keys_enc: string } | undefined;
      if (row) apiKey = parseEncryptedKeys(row.api_keys_enc)[0] || "";
    }

    const { baseUrl } = normalizeBaseUrl(params.baseUrl);
    const started = Date.now();
    try {
      const client = new OpenAI({ apiKey, baseURL: baseUrl });
      await client.chat.completions.create({
        model: params.testModel,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 4,
      });
      const latencyMs = Date.now() - started;
      return {
        ok: true,
        latencyMs,
        detail: `Connected via /chat/completions (${latencyMs}ms)`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        detail: err instanceof Error ? err.message : "Completion probe failed",
      };
    }
  }

  return {
    ok: false,
    latencyMs: modelsProbe.latencyMs,
    detail: modelsProbe.error || "Unable to reach endpoint",
  };
}