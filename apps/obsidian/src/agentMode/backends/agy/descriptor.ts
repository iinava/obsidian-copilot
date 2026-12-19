import { Notice } from "obsidian";
import {
  getSettings,
  subscribeToSettingsChange,
  type CopilotSettings,
} from "@/settings/model";
import { getVaultBase } from "@/utils/vaultPath";
import type {
  BackendDescriptor,
  BackendProcess,
  EnabledModelEntry,
  InstallState,
  ModelSelection,
  ModelSelectionSession,
  ModelWireCodec,
} from "@/agentMode/session/types";
import type { BackendStartArgs } from "@/agentMode/session/descriptor";
import type { Destination } from "@/types/destination";
import { AgyBackendProcess } from "./AgyBackendProcess";
import {
  discoverAgyModels,
  formatAgyModelWireId,
  getCachedAgyModels,
  parseAgyModelWireId,
} from "./agyModels";
import { AgyLogo } from "./AgyLogo";
import { AgySettingsPanel } from "./AgySettingsPanel";
import { openAgyInTerminal, resolveAgyBinarySync } from "./agyBinaryResolver";

const ABSENT_STATE: InstallState = Object.freeze({ kind: "absent" });
const READY_MANAGED_STATE: InstallState = Object.freeze({ kind: "ready", source: "managed" });
const READY_CUSTOM_STATE: InstallState = Object.freeze({ kind: "ready", source: "custom" });

const agyWire: ModelWireCodec = {
  encode: (selection: ModelSelection) => formatAgyModelWireId(selection),
  decode: (wireId: string) => ({
    selection: parseAgyModelWireId(wireId),
    provider: wireId.startsWith("claude-") ? "anthropic" : "google",
  }),
};

export const AgyBackendDescriptor: BackendDescriptor = {
  id: "agy",
  displayName: "Antigravity (agy)",
  Icon: AgyLogo,
  selfHostable: false,
  routesCopilotModels: false,
  setupDescription:
    "Google Antigravity CLI (Gemini Neon, Carbon, Helium, Hydrogen, Orchestrator) using your local agy subscription.",
  skillsProjectDir: ".agents/skills",
  crossDiscoveredAgents: [],
  restartOnManagedSkillsChange: false,
  restartOnProviderConfigChange: false,
  restartOnSystemPromptChange: false,
  listsSummarizedSessionTitles: false,
  wire: agyWire,

  async onPluginLoad(): Promise<void> {
    const binary = resolveAgyBinarySync(getSettings().agentMode?.backends?.agy?.binaryPath);
    if (binary) {
      void discoverAgyModels(binary);
    }
  },

  initialEnabledModels(models) {
    return models.map((m) => m.baseModelId);
  },

  getEnabledModelEntries(_settings: CopilotSettings): EnabledModelEntry[] {
    return getCachedAgyModels().map((m) => ({
      baseModelId: m.baseModelId,
      name: m.name,
      description: m.description,
      credentialState: "ok",
    }));
  },

  dataDestination(): Destination {
    return { kind: "cloud", label: "Google Antigravity" };
  },

  getInstallState(settings: CopilotSettings): InstallState {
    const customPath = settings.agentMode?.backends?.agy?.binaryPath;
    const found = resolveAgyBinarySync(customPath);
    if (found) {
      return customPath ? READY_CUSTOM_STATE : READY_MANAGED_STATE;
    }
    return ABSENT_STATE;
  },

  getResolvedBinaryPath(settings: CopilotSettings): string | null {
    return resolveAgyBinarySync(settings.agentMode?.backends?.agy?.binaryPath);
  },

  subscribeInstallState(cb: () => void): () => void {
    return subscribeToSettingsChange((prev, next) => {
      if (prev.agentMode?.backends?.agy?.binaryPath !== next.agentMode?.backends?.agy?.binaryPath) {
        cb();
      }
    });
  },

  openInstallUI(app): void {
    const found = resolveAgyBinarySync(getSettings().agentMode?.backends?.agy?.binaryPath);
    if (found) {
      const vaultBase = getVaultBase(app) || process.cwd();
      openAgyInTerminal(found, vaultBase);
    } else {
      new Notice(
        "Install Antigravity CLI in PowerShell: irm https://antigravity.google/cli/install.ps1 | iex",
        10000
      );
    }
  },

  createBackendProcess(_args: BackendStartArgs): BackendProcess {
    return new AgyBackendProcess({
      resolveBinaryPath: () =>
        resolveAgyBinarySync(getSettings().agentMode?.backends?.agy?.binaryPath),
      getDefaultModelWireId: () => {
        const saved = getSettings().agentMode?.backends?.agy?.defaultModel;
        return saved ? formatAgyModelWireId(saved) : null;
      },
    });
  },

  SettingsPanel: AgySettingsPanel,

  async applySelection(session: ModelSelectionSession, selection: ModelSelection): Promise<void> {
    await session.applyModelWireId(agyWire.encode(selection));
  },
};
