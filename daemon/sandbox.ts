import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  ensureOfflineGuardScript,
  getActivePythonExecutable,
  getVenvPipPath,
  killProcessTree,
  WORKSPACE_ROOT,
} from "./runtime";
import { syncCheckedVaultToWorkspace } from "./vault";
import type { ArtifactRef, WorkspaceNode } from "./types";

const MAX_INLINE_OUTPUT_CHARS = 8_000;
const DEFAULT_TIMEOUT_MS = 90_000;

const activeSessionPids = new Map<string, Set<number>>();

function trackPid(sessionId: string, pid: number | undefined) {
  if (!pid) return;
  let set = activeSessionPids.get(sessionId);
  if (!set) {
    set = new Set();
    activeSessionPids.set(sessionId, set);
  }
  set.add(pid);
}

function untrackPid(sessionId: string, pid: number | undefined) {
  if (!pid) return;
  activeSessionPids.get(sessionId)?.delete(pid);
}

export function killSessionSandboxProcesses(sessionId: string): number {
  const pids = activeSessionPids.get(sessionId);
  if (!pids || pids.size === 0) return 0;
  let count = 0;
  for (const pid of pids) {
    killProcessTree(pid);
    count++;
  }
  pids.clear();
  return count;
}

export function ensureSessionWorkspace(sessionId: string): string {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.join(WORKSPACE_ROOT, safeId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function resolveJailedPath(
  sessionId: string,
  relativePath: string
): string {
  const root = path.resolve(ensureSessionWorkspace(sessionId));
  const cleaned = relativePath.replace(/^[/\\]+/, "");
  const resolved = path.resolve(root, cleaned);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error(`Path traversal blocked: "${relativePath}" escapes workspace jail.`);
  }
  return resolved;
}

export function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".csv": "text/csv; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".typ": "text/plain; charset=utf-8",
    ".py": "text/x-python; charset=utf-8",
    ".go": "text/x-go; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".mp4": "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

function snapshotWorkspaceFiles(root: string): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "_vault" || entry.name === "__pycache__" || entry.name === "_scripts") {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const rel = path.relative(root, full).replace(/\\/g, "/");
        out.set(rel, fs.statSync(full).mtimeMs);
      }
    }
  };
  walk(root);
  return out;
}

export function buildArtifactRef(
  sessionId: string,
  relativePath: string,
  absPath: string
): ArtifactRef {
  const stat = fs.statSync(absPath);
  const relPosix = relativePath.replace(/\\/g, "/");
  const encodedPath = relPosix
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  return {
    id: crypto.createHash("sha1").update(`${sessionId}:${relPosix}`).digest("hex").slice(0, 12),
    filename: path.basename(relPosix),
    relativePath: relPosix,
    mimeType: guessMimeType(relPosix),
    sizeBytes: stat.size,
    url: `/artifacts/${encodeURIComponent(sessionId)}/${encodedPath}`,
  };
}

export function listWorkspaceTree(sessionId: string): WorkspaceNode[] {
  const root = ensureSessionWorkspace(sessionId);

  const walk = (dir: string): WorkspaceNode[] => {
    if (!fs.existsSync(dir)) return [];
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.name !== "__pycache__")
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    return entries.map((entry) => {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        return {
          name: entry.name,
          relativePath: rel,
          type: "folder" as const,
          children: walk(full),
        };
      }
      const ref = buildArtifactRef(sessionId, rel, full);
      return {
        name: entry.name,
        relativePath: rel,
        type: "file" as const,
        sizeBytes: ref.sizeBytes,
        mimeType: ref.mimeType,
        url: ref.url,
      };
    });
  };

  return walk(root);
}

export function workspaceHasFiles(sessionId: string): boolean {
  const dir = path.join(
    WORKSPACE_ROOT,
    sessionId.replace(/[^a-zA-Z0-9_-]/g, "_")
  );
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).length > 0;
}

const DESTRUCTIVE_CMD_REGEX =
  /\b(rm\s+-rf|del\s+\/s|rmdir\s+\/s|format\s+|diskpart|shutdown|reg\s+delete|remove-item\s+.*-recurse)\b/i;

const NETWORK_CMD_REGEX =
  /\b(curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|ssh|scp|nc|ncat|netcat)\b/i;

export async function runSandboxExec(params: {
  sessionId: string;
  language: "python" | "go" | "typst" | "ffmpeg";
  code?: string;
  args?: string[];
  filename?: string;
  offline: boolean;
  syncVault: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChunk?: (stream: "stdout" | "stderr", text: string) => void;
}): Promise<{
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  logArtifact?: ArtifactRef;
  artifacts: ArtifactRef[];
}> {
  const wsDir = ensureSessionWorkspace(params.sessionId);
  if (params.syncVault) {
    syncCheckedVaultToWorkspace(params.sessionId, wsDir);
  }

  const beforeFiles = snapshotWorkspaceFiles(wsDir);
  const scriptsDir = path.join(wsDir, "_scripts");
  if (!fs.existsSync(scriptsDir)) fs.mkdirSync(scriptsDir, { recursive: true });

  let cmd = "";
  let spawnArgs: string[] = [];
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: "utf-8" };

  if (params.offline) {
    const guardDir = ensureOfflineGuardScript();
    env.MINE_SANDBOX_OFFLINE = "1";
    env.PYTHONPATH = env.PYTHONPATH
      ? `${guardDir}${path.delimiter}${env.PYTHONPATH}`
      : guardDir;
    env.HTTP_PROXY = "http://127.0.0.1:9";
    env.HTTPS_PROXY = "http://127.0.0.1:9";
    env.ALL_PROXY = "http://127.0.0.1:9";
    env.NO_PROXY = "";
  }

  const runStamp = Date.now().toString(36);

  if (params.language === "python") {
    if (!params.code?.trim()) throw new Error("Python execution requires `code`.");
    if (params.offline && NETWORK_CMD_REGEX.test(params.code)) {
      // sitecustomize.py also blocks sockets at runtime
    }
    const scriptName = params.filename
      ? path.basename(params.filename)
      : `script_${runStamp}.py`;
    const scriptPath = path.join(scriptsDir, scriptName);
    fs.writeFileSync(scriptPath, params.code, "utf8");
    cmd = getActivePythonExecutable();
    spawnArgs = [scriptPath, ...(params.args || [])];
  } else if (params.language === "go") {
    if (!params.code?.trim()) throw new Error("Go execution requires `code`.");
    const goFile = path.join(scriptsDir, `main_${runStamp}.go`);
    fs.writeFileSync(goFile, params.code, "utf8");
    cmd = "go";
    spawnArgs = ["run", goFile, ...(params.args || [])];
  } else if (params.language === "typst") {
    if (!params.code?.trim()) throw new Error("Typst compilation requires `code`.");
    const outPdfName = (params.filename || `document_${runStamp}.pdf`).replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    );
    const pdfName = outPdfName.endsWith(".pdf") ? outPdfName : `${outPdfName}.pdf`;
    const typPath = path.join(scriptsDir, `${pdfName.replace(/\.pdf$/, "")}.typ`);
    const pdfPath = resolveJailedPath(params.sessionId, pdfName);
    fs.writeFileSync(typPath, params.code, "utf8");
    cmd = "typst";
    spawnArgs = ["compile", "--root", wsDir, typPath, pdfPath];
  } else if (params.language === "ffmpeg") {
    const ffArgs = params.args || [];
    const joined = ffArgs.join(" ");
    if (DESTRUCTIVE_CMD_REGEX.test(joined)) {
      throw new Error("Blocked potentially destructive arguments.");
    }
    if (params.offline && /https?:\/\//i.test(joined)) {
      throw new Error(
        "Sandbox Offline Lock is enabled: remote URLs are blocked in ffmpeg."
      );
    }
    for (const a of ffArgs) {
      if (a.includes("..")) {
        throw new Error(`Path traversal ("..") is not permitted in ffmpeg arguments.`);
      }
    }
    cmd = "ffmpeg";
    spawnArgs = ["-y", ...ffArgs];
  } else {
    throw new Error(`Unsupported sandbox language: ${params.language}`);
  }

  const started = Date.now();
  let stdout = "";
  let stderr = "";

  const exitCode = await new Promise<number>((resolve, reject) => {
    const child = spawn(cmd, spawnArgs, {
      cwd: wsDir,
      env,
      windowsHide: true,
    });

    trackPid(params.sessionId, child.pid);

    const timer = setTimeout(() => {
      if (child.pid) killProcessTree(child.pid);
      stderr += `\n[Timeout after ${params.timeoutMs || DEFAULT_TIMEOUT_MS}ms]`;
    }, params.timeoutMs || DEFAULT_TIMEOUT_MS);

    const onAbort = () => {
      if (child.pid) killProcessTree(child.pid);
      stderr += "\n[Aborted by user]";
    };
    params.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      stdout += text;
      params.onChunk?.("stdout", text);
    });

    child.stderr.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      stderr += text;
      params.onChunk?.("stderr", text);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
      untrackPid(params.sessionId, child.pid);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
      untrackPid(params.sessionId, child.pid);
      resolve(code ?? 1);
    });
  });

  const durationMs = Date.now() - started;

  // Offload oversized output to an artifact file so LLM context stays lean
  let truncated = false;
  let logArtifact: ArtifactRef | undefined;
  let finalStdout = stdout;
  let finalStderr = stderr;

  if (stdout.length + stderr.length > MAX_INLINE_OUTPUT_CHARS) {
    truncated = true;
    const artifactsDir = path.join(wsDir, "artifacts");
    if (!fs.existsSync(artifactsDir)) fs.mkdirSync(artifactsDir, { recursive: true });
    const logRel = `artifacts/output_${runStamp}.log`;
    const logAbs = path.join(wsDir, logRel);
    fs.writeFileSync(
      logAbs,
      `=== STDOUT ===\n${stdout}\n\n=== STDERR ===\n${stderr}`,
      "utf8"
    );
    logArtifact = buildArtifactRef(params.sessionId, logRel, logAbs);
    finalStdout =
      stdout.length > 4000
        ? `${stdout.slice(0, 2200)}\n\n... [truncated ${stdout.length - 3600} chars — full log in ${logRel}] ...\n\n${stdout.slice(-1400)}`
        : stdout;
    finalStderr =
      stderr.length > 3000
        ? `${stderr.slice(0, 1500)}\n... [truncated — full log in ${logRel}] ...\n${stderr.slice(-1500)}`
        : stderr;
  }

  // Detect newly created or modified workspace files as Artifact cards
  const afterFiles = snapshotWorkspaceFiles(wsDir);
  const artifacts: ArtifactRef[] = [];
  for (const [rel, mtime] of afterFiles.entries()) {
    const prev = beforeFiles.get(rel);
    if (prev === undefined || mtime > prev) {
      if (logArtifact && rel === logArtifact.relativePath) continue;
      artifacts.push(buildArtifactRef(params.sessionId, rel, path.join(wsDir, rel)));
    }
  }

  return {
    exitCode,
    durationMs,
    stdout: finalStdout,
    stderr: finalStderr,
    truncated,
    logArtifact,
    artifacts,
  };
}

/**
 * Dedicated dependency installation tool (`pip install` into sandbox `.venv`, or `go get`).
 * Always allowed to access package registries even when Offline Lock is ON for `sandbox_exec`.
 */
export async function runSandboxInstall(params: {
  sessionId: string;
  manager: "pip" | "go";
  packages: string[];
  signal?: AbortSignal;
  onChunk?: (stream: "stdout" | "stderr", text: string) => void;
}): Promise<{ exitCode: number; output: string; durationMs: number }> {
  const safePackages = params.packages
    .map((p) => p.trim())
    .filter((p) => /^[a-zA-Z0-9._\-/@=<>~[\],]+$/.test(p));

  if (safePackages.length === 0) {
    throw new Error("No valid package names provided.");
  }

  const wsDir = ensureSessionWorkspace(params.sessionId);
  let cmd = "";
  let args: string[] = [];

  if (params.manager === "pip") {
    const venvPip = getVenvPipPath();
    if (fs.existsSync(venvPip)) {
      cmd = venvPip;
      args = ["install", ...safePackages];
    } else {
      cmd = getActivePythonExecutable();
      args = ["-m", "pip", "install", ...safePackages];
    }
  } else {
    // Initialize go.mod in workspace if absent
    const goMod = path.join(wsDir, "go.mod");
    if (!fs.existsSync(goMod)) {
      fs.writeFileSync(goMod, `module mine_workspace\n\ngo 1.22\n`, "utf8");
    }
    cmd = "go";
    args = ["get", ...safePackages];
  }

  const started = Date.now();
  let output = "";

  const exitCode = await new Promise<number>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: wsDir, windowsHide: true });
    trackPid(params.sessionId, child.pid);

    const onAbort = () => {
      if (child.pid) killProcessTree(child.pid);
    };
    params.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      output += s;
      params.onChunk?.("stdout", s);
    });
    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      output += s;
      params.onChunk?.("stderr", s);
    });
    child.on("error", (err) => {
      params.signal?.removeEventListener("abort", onAbort);
      untrackPid(params.sessionId, child.pid);
      reject(err);
    });
    child.on("close", (code) => {
      params.signal?.removeEventListener("abort", onAbort);
      untrackPid(params.sessionId, child.pid);
      resolve(code ?? 1);
    });
  });

  return {
    exitCode,
    output: output.slice(-6000),
    durationMs: Date.now() - started,
  };
}

export function readWorkspaceTextArtifact(
  sessionId: string,
  relativePath: string,
  startLine = 1,
  maxLines = 200
): string {
  const abs = resolveJailedPath(sessionId, relativePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Artifact "${relativePath}" not found in workspace.`);
  }
  const content = fs.readFileSync(abs, "utf8");
  const lines = content.split(/\r?\n/);
  const from = Math.max(0, startLine - 1);
  const slice = lines.slice(from, from + Math.min(maxLines, 400));
  return `[Lines ${from + 1}-${from + slice.length} of ${lines.length}]\n${slice.join("\n")}`;
}

export const SANDBOX_EXEC_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "sandbox_exec",
    description:
      "Execute Python, Go, Typst (compiles to PDF), or FFmpeg inside the session's jailed local workspace directory. Any generated files (PDFs, PNG charts, CSVs, frames) are automatically surfaced to the user as downloadable Artifact cards. Attached Vault files are readable under `_vault/<filename>`.",
    parameters: {
      type: "object",
      properties: {
        language: {
          type: "string",
          enum: ["python", "go", "typst", "ffmpeg"],
          description:
            "Execution runtime. Use 'typst' to compile clean PDF documents, 'python' for analysis/charts/video dissection, 'go' for fast compiled utilities, 'ffmpeg' for media processing.",
        },
        code: {
          type: "string",
          description:
            "Source code for python, go, or typst. Omit for ffmpeg (pass CLI flags via `args`).",
        },
        filename: {
          type: "string",
          description:
            "Optional output PDF name for typst (e.g. 'report.pdf') or script name for python.",
        },
        args: {
          type: "array",
          items: { type: "string" },
          description: "Optional CLI arguments (required for ffmpeg).",
        },
      },
      required: ["language"],
    },
  },
};

export const SANDBOX_INSTALL_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "sandbox_install",
    description:
      "Install Python packages (into the isolated sandbox .venv via pip) or Go modules (via go get). Allowed even when Sandbox Offline Lock is ON.",
    parameters: {
      type: "object",
      properties: {
        manager: { type: "string", enum: ["pip", "go"] },
        packages: {
          type: "array",
          items: { type: "string" },
          description: "Package names to install (e.g. ['matplotlib', 'pandas', 'python-docx']).",
        },
      },
      required: ["manager", "packages"],
    },
  },
};

export const READ_ARTIFACT_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "read_artifact",
    description:
      "Read a slice of a text file or truncated execution log inside the session's workspace.",
    parameters: {
      type: "object",
      properties: {
        relative_path: { type: "string" },
        start_line: { type: "number" },
        max_lines: { type: "number" },
      },
      required: ["relative_path"],
    },
  },
};

export const LIST_WORKSPACE_TOOL_SCHEMA = {
  type: "function" as const,
  function: {
    name: "list_workspace",
    description: "List files currently inside the session's jailed workspace directory.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
};