import { execFile, spawn } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import type { RuntimeProbeDTO, RuntimeToolStatus } from "./types";

const execFileAsync = promisify(execFile);

export const SANDBOX_ROOT = path.join(process.cwd(), "sandbox");
export const VENV_DIR = path.join(SANDBOX_ROOT, ".venv");
export const OFFLINE_GUARD_DIR = path.join(SANDBOX_ROOT, "offline_guard");
export const WORKSPACE_ROOT = path.join(process.cwd(), "workspace");

export function getVenvPythonPath(): string {
  return process.platform === "win32"
    ? path.join(VENV_DIR, "Scripts", "python.exe")
    : path.join(VENV_DIR, "bin", "python");
}

export function getVenvPipPath(): string {
  return process.platform === "win32"
    ? path.join(VENV_DIR, "Scripts", "pip.exe")
    : path.join(VENV_DIR, "bin", "pip");
}

export function getActivePythonExecutable(): string {
  const venvPy = getVenvPythonPath();
  if (fs.existsSync(venvPy)) return venvPy;
  return process.platform === "win32" ? "python" : "python3";
}

export function ensureOfflineGuardScript(): string {
  if (!fs.existsSync(OFFLINE_GUARD_DIR)) {
    fs.mkdirSync(OFFLINE_GUARD_DIR, { recursive: true });
  }
  const guardFile = path.join(OFFLINE_GUARD_DIR, "sitecustomize.py");
  if (!fs.existsSync(guardFile)) {
    fs.writeFileSync(
      guardFile,
      `import os, socket

if os.environ.get("MINE_SANDBOX_OFFLINE") == "1":
    _orig_connect = socket.socket.connect
    _orig_connect_ex = socket.socket.connect_ex

    def _is_loopback(addr):
        if isinstance(addr, tuple) and len(addr) >= 1:
            host = str(addr[0]).lower()
            return host in ("127.0.0.1", "localhost", "::1", "")
        return False

    def _guarded_connect(self, address):
        if not _is_loopback(address):
            raise PermissionError(
                f"mine-agent Sandbox Offline Lock blocked outbound connection to {address}"
            )
        return _orig_connect(self, address)

    def _guarded_connect_ex(self, address):
        if not _is_loopback(address):
            raise PermissionError(
                f"mine-agent Sandbox Offline Lock blocked outbound connection to {address}"
            )
        return _orig_connect_ex(self, address)

    socket.socket.connect = _guarded_connect
    socket.socket.connect_ex = _guarded_connect_ex
`,
      "utf8"
    );
  }
  return OFFLINE_GUARD_DIR;
}

async function probeBinary(
  name: string,
  command: string,
  args: string[],
  installHint: string
): Promise<RuntimeToolStatus> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: 4000,
      windowsHide: true,
    });
    const firstLine = (stdout || stderr || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return {
      name,
      command,
      available: true,
      version: firstLine || "installed",
      installHint,
    };
  } catch {
    return {
      name,
      command,
      available: false,
      version: "Not found on PATH",
      installHint,
    };
  }
}

export async function probeRuntimeEnvironment(): Promise<RuntimeProbeDTO> {
  const venvPython = getVenvPythonPath();
  const venvReady = fs.existsSync(venvPython);
  const pyCmd = venvReady
    ? venvPython
    : process.platform === "win32"
      ? "python"
      : "python3";

  const [python, go, ffmpeg, typst, pymupdfCheck] = await Promise.all([
    probeBinary(
      "Python",
      pyCmd,
      ["--version"],
      "winget install Python.Python.3.12"
    ),
    probeBinary("Go", "go", ["version"], "winget install GoLang.Go"),
    probeBinary(
      "FFmpeg",
      "ffmpeg",
      ["-version"],
      "winget install Gyan.FFmpeg"
    ),
    probeBinary(
      "Typst",
      "typst",
      ["--version"],
      "winget install Typst.Typst"
    ),
    probeBinary(
      "PyMuPDF",
      pyCmd,
      ["-c", "import fitz; print(fitz.__doc__.splitlines()[0])"],
      "Click 'Bootstrap Python .venv' to install pymupdf"
    ),
  ]);

  return {
    platform: process.platform,
    venvReady,
    venvPythonPath: venvPython,
    pymupdfReady: pymupdfCheck.available,
    tools: [python, go, ffmpeg, typst, pymupdfCheck],
  };
}

/**
 * Creates `./sandbox/.venv` and installs `pymupdf` so PDF Vault chunking
 * and Python sandbox scripts run isolated from system Python.
 */
export async function bootstrapPythonVenv(): Promise<{
  ok: boolean;
  output: string;
}> {
  if (!fs.existsSync(SANDBOX_ROOT)) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
  }
  ensureOfflineGuardScript();

  const logs: string[] = [];
  const runCmd = (cmd: string, args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, args, {
        cwd: SANDBOX_ROOT,
        windowsHide: true,
      });
      child.stdout.on("data", (d: Buffer) => logs.push(d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => logs.push(d.toString("utf8")));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`${cmd} exited with code ${code}`));
      });
    });

  try {
    const sysPython = process.platform === "win32" ? "python" : "python3";
    if (!fs.existsSync(getVenvPythonPath())) {
      logs.push(`Creating virtual environment at ${VENV_DIR}...\n`);
      await runCmd(sysPython, ["-m", "venv", VENV_DIR]);
    }
    logs.push(`Installing pymupdf into sandbox .venv...\n`);
    await runCmd(getVenvPipPath(), ["install", "--upgrade", "pymupdf"]);
    return { ok: true, output: logs.join("") };
  } catch (err: unknown) {
    return {
      ok: false,
      output: `${logs.join("")}\nError: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Kills a child process AND its entire process tree on Windows 11 (`taskkill /T /F`)
 * so spawned python.exe / ffmpeg.exe / go.exe children never survive as orphans.
 */
export function killProcessTree(pid: number): void {
  if (!pid || pid <= 0) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already exited
    }
  }
}

export function revealInExplorer(absPath: string): void {
  if (!fs.existsSync(absPath)) {
    throw new Error("File no longer exists on disk.");
  }
  if (process.platform === "win32") {
    const child = spawn("explorer.exe", [`/select,${absPath}`], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } else if (process.platform === "darwin") {
    const child = spawn("open", ["-R", absPath], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } else {
    const child = spawn("xdg-open", [path.dirname(absPath)], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  }
}