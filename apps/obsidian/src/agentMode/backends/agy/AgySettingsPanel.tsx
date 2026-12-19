import React, { useState } from "react";
import type { App, PluginManifest } from "obsidian";
import { getSettings, updateAgentModeBackendFields } from "@/settings/model";
import { getVaultBase } from "@/utils/vaultPath";
import { openAgyInTerminal, resolveAgyBinarySync } from "./agyBinaryResolver";

export const AgySettingsPanel: React.FC<{ app: App; manifest: PluginManifest }> = ({ app }) => {
  const settings = getSettings();
  const [binaryPath, setBinaryPath] = useState(settings.agentMode?.backends?.agy?.binaryPath ?? "");
  const resolved = resolveAgyBinarySync(binaryPath || undefined);

  const handleSavePath = (next: string) => {
    setBinaryPath(next);
    updateAgentModeBackendFields("agy", { binaryPath: next.trim() || undefined });
  };

  const handleOpenTerminal = () => {
    const vaultBase = getVaultBase(app) || process.cwd();
    openAgyInTerminal(resolved || "agy", vaultBase);
  };

  return (
    <div className="tw-flex tw-flex-col tw-gap-3 tw-py-2">
      <div className="tw-flex tw-items-center tw-justify-between tw-gap-2">
        <div className="tw-flex tw-flex-col">
          <span className="tw-text-sm tw-font-medium">Antigravity CLI (`agy`)</span>
          <span className="tw-text-xs tw-text-muted-foreground">
            {resolved ? `Detected: ${resolved}` : "Not detected — install agy CLI first."}
          </span>
        </div>
        <button
          type="button"
          className="mod-cta"
          onClick={handleOpenTerminal}
        >
          Open in Terminal (/model, /login)
        </button>
      </div>

      <div className="tw-flex tw-flex-col tw-gap-1">
        <label className="tw-text-xs tw-text-muted-foreground">
          Custom `agy` executable path (optional)
        </label>
        <input
          type="text"
          value={binaryPath}
          placeholder="Auto-detected from AppData/Local/agy/bin/agy.exe"
          onChange={(e) => handleSavePath(e.target.value)}
          className="tw-w-full"
        />
      </div>
    </div>
  );
};
