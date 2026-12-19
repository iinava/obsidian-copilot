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
import { AgyBackendProcess, AGY_DEFAULT_MODEL_ID } from "./AgyBackendProcess";
import { AgyLogo } from "./AgyLogo";
import { AgySettingsPanel } from "./AgySettingsPanel";
import { openAgyInTerminal, resolveAgyBinarySync } from "./agyBinaryResolver";

const agyWire: ModelWireCodec = {
  encode: (selection: ModelSelection) => selection.baseModelId || AGY_DEFAULT_MODEL_ID,
  decode: (wireId: string) => ({
    selection: { baseModelId: wireId || AGY_DEFAULT_MODEL_ID, effort: null },
    provider: "google",
  }),
};

export const AgyBackendDescriptor: BackendDescriptor = {
  id: "agy",
  displayName: "Antigravity (agy)",
  Icon: AgyLogo,
  selfHostable: false,
  routesCopilotModels: false,
  setupDescription:
    "Google Antigravity CLI (Gemini 4 Neon, Carbon, Hydrogen) using your local agy subscription.",
  skillsProjectDir: ".agents/skills",
  crossDiscoveredAgents: [],
  restartOnManagedSkillsChange: false,
  restartOnProviderConfigChange: false,
  restartOnSystemPromptChange: false,
  listsSummarizedSessionTitles: false,
  wire: agyWire,

  initialEnabledModels(models) {
    return models.map((m) => m.baseModelId);
  },

  getEnabledModelEntries(_settings: CopilotSettings): EnabledModelEntry[] {
    return [
      {
        baseModelId: AGY_DEFAULT_MODEL_ID,
        name: "Antigravity (Terminal Default)",
        description: "Uses the active model configured in your agy CLI (/model)",
        credentialState: "ok",
      },
    ];
  },

  dataDestination(): Destination {
    return { kind: "cloud", label: "Google Antigravity" };
  },

  getInstallState(settings: CopilotSettings): InstallState {
    const customPath = settings.agentMode?.backends?.agy?.binaryPath;
    const found = resolveAgyBinarySync(customPath);
    if (found) {
      return { kind: "ready", source: customPath ? "custom" : "managed" };
    }
    return { kind: "absent" };
  },

  getResolvedBinaryPath(settings: CopilotSettings): string | null {
    return resolveAgyBinarySync(settings.agentMode?.backends?.agy?.binaryPath);
  },

  subscribeInstallState(cb: () => void): () => void {
    return subscribeToSettingsChange(cb);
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
    });
  },

  SettingsPanel: AgySettingsPanel,

  async applySelection(session: ModelSelectionSession, selection: ModelSelection): Promise<void> {
    await session.applyModelWireId(agyWire.encode(selection));
  },
};
