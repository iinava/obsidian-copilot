import { requireNodeModule } from "@/utils/desktopRuntime";
import { detectBinary } from "@/utils/detectBinary";

export function resolveAgyBinarySync(overridePath?: string): string | null {
  try {
    const fs = requireNodeModule<typeof import("node:fs")>("fs");
    const os = requireNodeModule<typeof import("node:os")>("os");
    const path = requireNodeModule<typeof import("node:path")>("path");

    const trimmed = overridePath?.trim();
    if (trimmed && fs.existsSync(trimmed)) {
      return trimmed;
    }

    const home = os.homedir();
    const candidates =
      process.platform === "win32"
        ? [
            path.join(
              process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"),
              "agy",
              "bin",
              "agy.exe"
            ),
            path.join(home, ".local", "bin", "agy.exe"),
          ]
        : [
            path.join(home, ".local", "bin", "agy"),
            "/usr/local/bin/agy",
            "/opt/homebrew/bin/agy",
          ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } catch {
    // Non-desktop or fs unavailable
  }
  return null;
}

export async function detectAgyBinaryPath(overridePath?: string): Promise<string | null> {
  const syncPath = resolveAgyBinarySync(overridePath);
  if (syncPath) return syncPath;
  return await detectBinary("agy");
}

export function openAgyInTerminal(binaryPath: string, cwd: string): void {
  const { spawn } = requireNodeModule<typeof import("node:child_process")>("child_process");
  if (process.platform === "win32") {
    const safeCmd = binaryPath.replace(/'/g, "''");
    const safePath = cwd.replace(/'/g, "''");
    const psScript = `Set-Location '${safePath}'; Write-Host 'Antigravity CLI (use /model or /login, then close when done)...' -ForegroundColor Cyan; & '${safeCmd}'`;
    const child = spawn(
      "cmd.exe",
      ["/c", "start", "powershell.exe", "-NoExit", "-Command", psScript],
      { cwd, detached: true, stdio: "ignore" }
    );
    child.unref();
  } else if (process.platform === "darwin") {
    const script = `tell application "Terminal" to do script "cd '${cwd.replace(/'/g, "'\\''")}' && '${binaryPath.replace(/'/g, "'\\''")}'"`;
    const child = spawn("osascript", ["-e", script], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    const child = spawn("x-terminal-emulator", ["-e", binaryPath], {
      cwd,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  }
}
