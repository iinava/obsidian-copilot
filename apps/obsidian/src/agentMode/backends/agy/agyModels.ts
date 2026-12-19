import { sortEffortOptions, type EffortOption } from "@/lib/model-effort";
import { requireNodeModule } from "@/utils/desktopRuntime";
import type { ModelEntry, ModelSelection } from "@/agentMode/session/types";

export const AGY_DEFAULT_MODEL_ID = "default";

const EFFORT_SUFFIX_RE = /-(none|minimal|low|medium|high|xhigh|max)$/i;
const DISPLAY_EFFORT_RE = /\s*\((None|Minimal|Low|Medium|High|XHigh|Max)\)\s*$/i;

const EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

export function parseAgyModelWireId(wireId: string): ModelSelection {
  const trimmed = (wireId || "").trim();
  if (!trimmed || trimmed === AGY_DEFAULT_MODEL_ID) {
    return { baseModelId: AGY_DEFAULT_MODEL_ID, effort: null };
  }
  const match = trimmed.match(EFFORT_SUFFIX_RE);
  if (match) {
    const effort = match[1].toLowerCase();
    const baseModelId = trimmed.slice(0, -match[0].length);
    return { baseModelId, effort };
  }
  return { baseModelId: trimmed, effort: null };
}

export function formatAgyModelWireId(selection: ModelSelection): string {
  const base = (selection.baseModelId || "").trim();
  if (!base || base === AGY_DEFAULT_MODEL_ID) return AGY_DEFAULT_MODEL_ID;
  if (selection.effort) return `${base}-${selection.effort.toLowerCase()}`;
  return base;
}

export function fallbackAgyModelCatalog(): ModelEntry[] {
  return [
    {
      baseModelId: AGY_DEFAULT_MODEL_ID,
      name: "Antigravity (Terminal Default)",
      description: "Uses the active model configured in your agy CLI (/model)",
      provider: "google",
      effortOptions: [],
    },
  ];
}

export function parseAgyModelsOutput(stdout: string): ModelEntry[] {
  const grouped = new Map<
    string,
    { name: string; provider: string | null; efforts: Map<string, EffortOption> }
  >();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes("\t")) continue;
    const [rawId, rawDisplay] = line.split("\t").map((s) => s.trim());
    if (!rawId || !rawDisplay) continue;

    const { baseModelId, effort } = parseAgyModelWireId(rawId);
    const baseName = rawDisplay.replace(DISPLAY_EFFORT_RE, "").trim() || rawDisplay;
    const provider = rawId.startsWith("claude-") ? "anthropic" : "google";

    let entry = grouped.get(baseModelId);
    if (!entry) {
      entry = { name: baseName, provider, efforts: new Map() };
      grouped.set(baseModelId, entry);
    }
    if (effort) {
      entry.efforts.set(effort, {
        value: effort,
        label: EFFORT_LABELS[effort] ?? effort,
      });
    }
  }

  const entries: ModelEntry[] = [];
  for (const [baseModelId, info] of grouped) {
    entries.push({
      baseModelId,
      name: info.name,
      provider: info.provider,
      effortOptions: sortEffortOptions(Array.from(info.efforts.values())),
    });
  }

  return entries.length > 0 ? entries : fallbackAgyModelCatalog();
}

let cachedCatalog: ModelEntry[] | null = null;
let inflightDiscovery: Promise<ModelEntry[]> | null = null;
const catalogListeners = new Set<() => void>();

export function getCachedAgyModels(): ModelEntry[] {
  return cachedCatalog ?? fallbackAgyModelCatalog();
}

export function subscribeAgyModels(listener: () => void): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

export function discoverAgyModels(binaryPath: string | null): Promise<ModelEntry[]> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (!binaryPath) return Promise.resolve(fallbackAgyModelCatalog());
  if (inflightDiscovery) return inflightDiscovery;

  inflightDiscovery = new Promise<ModelEntry[]>((resolve) => {
    try {
      const { spawn } = requireNodeModule<typeof import("node:child_process")>("child_process");
      const child = spawn(binaryPath, ["models"], {
        env: process.env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      if (child.stdout) {
        child.stdout.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
      }

      const finish = () => {
        const parsed = parseAgyModelsOutput(stdout);
        if (parsed.length > 0 && parsed[0].baseModelId !== AGY_DEFAULT_MODEL_ID) {
          cachedCatalog = parsed;
          for (const listener of catalogListeners) {
            listener();
          }
        }
        inflightDiscovery = null;
        resolve(cachedCatalog ?? fallbackAgyModelCatalog());
      };

      child.on("error", finish);
      child.on("close", finish);
    } catch {
      inflightDiscovery = null;
      resolve(fallbackAgyModelCatalog());
    }
  });

  return inflightDiscovery;
}
