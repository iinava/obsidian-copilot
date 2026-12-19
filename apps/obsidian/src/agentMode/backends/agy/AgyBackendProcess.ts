import type { ChildProcess } from "node:child_process";
import { v4 as uuidv4 } from "uuid";
import { requireNodeModule } from "@/utils/desktopRuntime";
import type {
  AgentToolKind,
  BackendProcess,
  BackendState,
  CancelInput,
  CopilotMode,
  ListSessionsInput,
  ListSessionsOutput,
  LoadSessionInput,
  LoadSessionOutput,
  ModelEntry,
  OpenSessionInput,
  OpenSessionOutput,
  PermissionDecision,
  PermissionPrompt,
  PromptContent,
  PromptInput,
  ResumeSessionInput,
  ResumeSessionOutput,
  SessionEvent,
  SessionId,
  SessionUpdate,
  SessionUpdateHandler,
} from "@/agentMode/session/types";
import {
  AGY_DEFAULT_MODEL_ID,
  discoverAgyModels,
  formatAgyModelWireId,
  getCachedAgyModels,
  parseAgyModelWireId,
} from "./agyModels";

export { AGY_DEFAULT_MODEL_ID };

interface AgySessionState {
  cwd: string;
  agyConversationId?: string;
  modelWireId: string;
  mode: CopilotMode;
  activeChild?: ChildProcess;
  aborted?: boolean;
}

export interface AgyBackendProcessOptions {
  resolveBinaryPath: () => string | null;
  getDefaultModelWireId?: () => string | null;
}

function classifyAgyTool(
  toolName: string,
  params: Record<string, unknown>
): { kind: AgentToolKind; title: string; filePath?: string } {
  const n = toolName.toLowerCase();
  const rawPath =
    (typeof params.Path === "string" && params.Path) ||
    (typeof params.path === "string" && params.path) ||
    (typeof params.file_path === "string" && params.file_path) ||
    (typeof params.TargetFile === "string" && params.TargetFile) ||
    (typeof params.DirectoryPath === "string" && params.DirectoryPath) ||
    undefined;

  const pathMod = requireNodeModule<typeof import("node:path")>("path");
  const shortName = rawPath ? pathMod.basename(rawPath) : undefined;

  if (n.includes("read") || n.includes("view_file") || n.includes("list_dir")) {
    return {
      kind: "read",
      title: shortName ? `Read ${shortName}` : toolName,
      filePath: rawPath,
    };
  }
  if (n.includes("write") || n.includes("edit") || n.includes("replace")) {
    return {
      kind: "edit",
      title: shortName ? `Write ${shortName}` : toolName,
      filePath: rawPath,
    };
  }
  if (n.includes("grep") || n.includes("find") || n.includes("search")) {
    const query =
      (typeof params.Query === "string" && params.Query) ||
      (typeof params.Pattern === "string" && params.Pattern) ||
      (typeof params.query === "string" && params.query) ||
      undefined;
    return {
      kind: "search",
      title: query ? `Search "${query}"` : "Search vault",
      filePath: rawPath,
    };
  }
  if (n.includes("command") || n.includes("run")) {
    const cmd =
      typeof params.CommandLine === "string" ? params.CommandLine.slice(0, 60) : undefined;
    return {
      kind: "execute",
      title: cmd ? `Run ${cmd}` : "Run command",
    };
  }
  return {
    kind: "other",
    title: shortName ? `${toolName} ${shortName}` : toolName,
    filePath: rawPath,
  };
}

function promptContentToText(blocks: PromptContent[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text" && block.text) {
      parts.push(block.text);
    } else if (block.type === "resource_link") {
      parts.push(`[Attached resource: ${block.name || block.uri} (${block.uri})]`);
    }
  }
  return parts.join("\n\n").trim();
}

function pickInitialWireId(catalog: ModelEntry[], preferred: string | null | undefined): string {
  if (preferred && preferred !== AGY_DEFAULT_MODEL_ID) {
    return preferred;
  }
  // Prefer a fast default if available, otherwise the first discovered model
  const hydrogen = catalog.find((m) => m.baseModelId === "gemini-4-hydrogen");
  if (hydrogen) {
    const low = hydrogen.effortOptions.find((e) => e.value === "low");
    return formatAgyModelWireId({
      baseModelId: hydrogen.baseModelId,
      effort: low?.value ?? hydrogen.effortOptions[0]?.value ?? null,
    });
  }
  const first = catalog[0];
  if (first && first.baseModelId !== AGY_DEFAULT_MODEL_ID) {
    return formatAgyModelWireId({
      baseModelId: first.baseModelId,
      effort: first.effortOptions[0]?.value ?? null,
    });
  }
  return AGY_DEFAULT_MODEL_ID;
}

function buildAgyState(session: AgySessionState, catalog: ModelEntry[]): BackendState {
  const current = parseAgyModelWireId(session.modelWireId);
  return {
    model: {
      current,
      availableModels: catalog,
      apply: { kind: "setModel" },
    },
    mode: {
      current: session.mode,
      options: [
        { value: "auto", label: "Auto" },
        { value: "default", label: "Ask" },
        { value: "plan", label: "Plan" },
      ],
      apply: {
        auto: { kind: "setMode", nativeId: "auto" },
        default: { kind: "setMode", nativeId: "default" },
        plan: { kind: "setMode", nativeId: "plan" },
      },
    },
  };
}

export class AgyBackendProcess implements BackendProcess {
  private readonly opts: AgyBackendProcessOptions;
  private readonly sessions = new Map<SessionId, AgySessionState>();
  private readonly sessionHandlers = new Map<SessionId, SessionUpdateHandler>();
  private readonly exitListeners = new Set<() => void>();
  private running = true;

  constructor(opts: AgyBackendProcessOptions) {
    this.opts = opts;
  }

  isRunning(): boolean {
    return this.running;
  }

  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  setPermissionPrompter(_fn: (req: PermissionPrompt) => Promise<PermissionDecision>): void {
    // Headless agy uses --dangerously-skip-permissions in auto mode
  }

  registerSessionHandler(sessionId: SessionId, handler: SessionUpdateHandler): () => void {
    this.sessionHandlers.set(sessionId, handler);
    return () => {
      if (this.sessionHandlers.get(sessionId) === handler) {
        this.sessionHandlers.delete(sessionId);
      }
    };
  }

  private emit(sessionId: SessionId, update: SessionUpdate): void {
    const handler = this.sessionHandlers.get(sessionId);
    if (!handler) return;
    const event: SessionEvent = {
      sessionId,
      update,
      occurredAt: Date.now(),
    };
    handler(event);
  }

  async newSession(params: OpenSessionInput): Promise<OpenSessionOutput> {
    const catalog = await discoverAgyModels(this.opts.resolveBinaryPath());
    const sessionId = uuidv4();
    const stateObj: AgySessionState = {
      cwd: params.cwd,
      modelWireId: pickInitialWireId(catalog, this.opts.getDefaultModelWireId?.()),
      mode: "auto",
    };
    this.sessions.set(sessionId, stateObj);
    return { sessionId, state: buildAgyState(stateObj, catalog) };
  }

  async resumeSession(params: ResumeSessionInput): Promise<ResumeSessionOutput> {
    const catalog = await discoverAgyModels(this.opts.resolveBinaryPath());
    const existing = this.sessions.get(params.sessionId);
    if (existing) {
      existing.cwd = params.cwd;
      return { sessionId: params.sessionId, state: buildAgyState(existing, catalog) };
    }
    const stateObj: AgySessionState = {
      cwd: params.cwd,
      agyConversationId: params.sessionId,
      modelWireId: pickInitialWireId(catalog, this.opts.getDefaultModelWireId?.()),
      mode: "auto",
    };
    this.sessions.set(params.sessionId, stateObj);
    return { sessionId: params.sessionId, state: buildAgyState(stateObj, catalog) };
  }

  async loadSession(params: LoadSessionInput): Promise<LoadSessionOutput> {
    return this.resumeSession(params);
  }

  async listSessions(_params: ListSessionsInput): Promise<ListSessionsOutput> {
    return { sessions: [] };
  }

  async setSessionModel(params: { sessionId: SessionId; modelId: string }): Promise<BackendState> {
    const session = this.sessions.get(params.sessionId);
    if (!session) throw new Error(`Unknown session ${params.sessionId}`);
    session.modelWireId = params.modelId || AGY_DEFAULT_MODEL_ID;
    const state = buildAgyState(session, getCachedAgyModels());
    this.emit(params.sessionId, { sessionUpdate: "state_changed", state });
    return state;
  }

  isSetSessionModelSupported(): boolean {
    return true;
  }

  async setSessionMode(params: { sessionId: SessionId; modeId: string }): Promise<BackendState> {
    const session = this.sessions.get(params.sessionId);
    if (!session) throw new Error(`Unknown session ${params.sessionId}`);
    const nextMode: CopilotMode =
      params.modeId === "plan" || params.modeId === "default" ? params.modeId : "auto";
    session.mode = nextMode;
    const state = buildAgyState(session, getCachedAgyModels());
    this.emit(params.sessionId, { sessionUpdate: "state_changed", state });
    return state;
  }

  isSetSessionModeSupported(): boolean {
    return true;
  }

  async setSessionConfigOption(params: {
    sessionId: SessionId;
    configId: string;
    value: string;
  }): Promise<BackendState> {
    const session = this.sessions.get(params.sessionId);
    if (!session) throw new Error(`Unknown session ${params.sessionId}`);
    return buildAgyState(session, getCachedAgyModels());
  }

  isSetSessionConfigOptionSupported(): boolean {
    return false;
  }

  async prompt(params: PromptInput): Promise<void> {
    const session = this.sessions.get(params.sessionId);
    if (!session) {
      throw new Error(`Unknown session ${params.sessionId}`);
    }

    const binary = this.opts.resolveBinaryPath();
    if (!binary) {
      throw new Error(
        "Antigravity CLI (agy) was not found. Install it with: irm https://antigravity.google/cli/install.ps1 | iex"
      );
    }

    const { spawn } = requireNodeModule<typeof import("node:child_process")>("child_process");
    const readline = requireNodeModule<typeof import("node:readline")>("readline");

    const rawText = promptContentToText(params.prompt);
    const turnId = uuidv4();
    const messageId = uuidv4();
    session.aborted = false;

    this.emit(params.sessionId, {
      sessionUpdate: "message_delivered",
      promptId: params.promptId,
    });
    this.emit(params.sessionId, { sessionUpdate: "busy_changed", busy: true });
    this.emit(params.sessionId, {
      sessionUpdate: "turn_started",
      turnId,
      startedAt: Date.now(),
    });

    const runAttempt = (
      allowRetryWithoutConversation: boolean
    ): Promise<{ error?: Error; retryFresh?: boolean }> =>
      new Promise((resolve) => {
        const effectivePrompt = session.agyConversationId
          ? rawText
          : [
              "You are running inside Obsidian Copilot (headless mode). Never call interactive ask_question tools—ask any clarifying questions in plain text. When creating files or folders, use write_file directly and respond concisely with [[wikilinks]].",
              "",
              rawText,
            ].join("\n");

        const args: string[] = ["--output-format", "stream-json"];
        if (session.mode === "auto") {
          args.push("--dangerously-skip-permissions");
        } else if (session.mode === "plan") {
          args.push("--mode", "plan");
        }
        if (session.modelWireId && session.modelWireId !== AGY_DEFAULT_MODEL_ID) {
          args.push("--model", session.modelWireId);
        }
        if (session.agyConversationId) {
          args.push("--conversation", session.agyConversationId);
        }
        args.push("-p", effectivePrompt);

        const child = spawn(binary, args, {
          cwd: session.cwd,
          env: process.env,
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
        session.activeChild = child;

        if (child.stdin) {
          child.stdin.end();
        }

        let streamedAnyText = false;
        let stderrText = "";
        let resultError: string | undefined;
        const seenTools = new Set<string>();

        const handleLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("{")) return;

          let obj: Record<string, unknown>;
          try {
            obj = JSON.parse(trimmed) as Record<string, unknown>;
          } catch {
            return;
          }

          if (obj.event === "init") {
            if (typeof obj.conversation_id === "string" && obj.conversation_id) {
              session.agyConversationId = obj.conversation_id;
            }
            return;
          }

          if (
            obj.event === "step_update" &&
            obj.step_update &&
            typeof obj.step_update === "object"
          ) {
            const su = obj.step_update as Record<string, unknown>;
            if (typeof su.conversation_id === "string" && su.conversation_id) {
              session.agyConversationId = su.conversation_id;
            }

            if (
              su.step_type === "agent_response" &&
              typeof su.text_delta === "string" &&
              su.text_delta
            ) {
              streamedAnyText = true;
              this.emit(params.sessionId, {
                sessionUpdate: "agent_message_chunk",
                messageId,
                content: { type: "text", text: su.text_delta },
              });
              return;
            }

            if (su.step_type === "tool" && typeof su.tool_name === "string") {
              const toolCallId = `agy-tool-${su.step_index ?? seenTools.size}`;
              const toolInfo = (su.tool_info && typeof su.tool_info === "object"
                ? (su.tool_info as Record<string, unknown>)
                : {}) as Record<string, unknown>;
              const toolParams = (toolInfo.parameters && typeof toolInfo.parameters === "object"
                ? (toolInfo.parameters as Record<string, unknown>)
                : {}) as Record<string, unknown>;
              const { kind, title, filePath } = classifyAgyTool(su.tool_name, toolParams);
              const locations = filePath ? [{ path: filePath }] : undefined;

              if (!seenTools.has(toolCallId)) {
                seenTools.add(toolCallId);
                this.emit(params.sessionId, {
                  sessionUpdate: "tool_call",
                  toolCallId,
                  title,
                  kind,
                  status: su.state === "DONE" ? "completed" : "in_progress",
                  rawInput: toolParams,
                  locations,
                  vendorToolName: su.tool_name,
                });
              } else {
                this.emit(params.sessionId, {
                  sessionUpdate: "tool_call_update",
                  toolCallId,
                  title,
                  kind,
                  status:
                    su.state === "DONE"
                      ? "completed"
                      : su.state === "ERROR" || su.state === "FAILED"
                        ? "failed"
                        : "in_progress",
                  locations,
                  vendorToolName: su.tool_name,
                });
              }
            }
            return;
          }

          if (obj.event === "result" && obj.result && typeof obj.result === "object") {
            const res = obj.result as Record<string, unknown>;
            if (typeof res.conversation_id === "string" && res.conversation_id) {
              session.agyConversationId = res.conversation_id;
            }
            if (typeof res.error === "string" && res.error.trim()) {
              resultError = res.error.trim();
            }
            if (!streamedAnyText && typeof res.response === "string" && res.response.trim()) {
              streamedAnyText = true;
              this.emit(params.sessionId, {
                sessionUpdate: "agent_message_chunk",
                messageId,
                content: { type: "text", text: res.response },
              });
            }
            if (res.usage && typeof res.usage === "object") {
              const u = res.usage as Record<string, unknown>;
              if (typeof u.total_tokens === "number") {
                this.emit(params.sessionId, {
                  sessionUpdate: "usage_update",
                  usage: {
                    usedTokens: u.total_tokens,
                    inputTokens: typeof u.input_tokens === "number" ? u.input_tokens : undefined,
                    outputTokens: typeof u.output_tokens === "number" ? u.output_tokens : undefined,
                    cacheReadTokens:
                      typeof u.cache_read_tokens === "number" ? u.cache_read_tokens : undefined,
                    updatedAt: Date.now(),
                  },
                });
              }
            }
          }
        };

        if (child.stdout) {
          const rl = readline.createInterface({ input: child.stdout });
          rl.on("line", handleLine);
        }
        if (child.stderr) {
          child.stderr.on("data", (chunk: Buffer) => {
            stderrText += chunk.toString("utf8");
          });
        }

        const done = (out: { error?: Error; retryFresh?: boolean }) => {
          if (session.activeChild === child) {
            session.activeChild = undefined;
          }
          resolve(out);
        };

        child.on("error", (err) => {
          done(session.aborted ? {} : { error: err });
        });

        child.on("close", (code) => {
          if (session.aborted) {
            done({});
            return;
          }
          const combinedErr = (resultError || stderrText.trim() || "").toLowerCase();
          if (
            allowRetryWithoutConversation &&
            session.agyConversationId &&
            !streamedAnyText &&
            combinedErr.includes("conversation") &&
            combinedErr.includes("not found")
          ) {
            session.agyConversationId = undefined;
            done({ retryFresh: true });
            return;
          }
          if (resultError) {
            done({ error: new Error(resultError) });
            return;
          }
          if (code !== 0 && !streamedAnyText) {
            done({ error: new Error(stderrText.trim() || `agy exited with code ${code}`) });
            return;
          }
          done({});
        });
      });

    let outcome = await runAttempt(true);
    if (outcome.retryFresh && !session.aborted) {
      outcome = await runAttempt(false);
    }

    this.emit(params.sessionId, {
      sessionUpdate: "turn_ended",
      turnId,
      stopReason: session.aborted ? "cancelled" : "end_turn",
      ...(outcome.error ? { error: outcome.error } : {}),
    });
    this.emit(params.sessionId, { sessionUpdate: "busy_changed", busy: false });
  }

  async cancel(params: CancelInput): Promise<void> {
    const session = this.sessions.get(params.sessionId);
    if (!session || !session.activeChild) return;
    session.aborted = true;
    const child = session.activeChild;
    try {
      if (process.platform === "win32" && child.pid) {
        const { spawn } = requireNodeModule<typeof import("node:child_process")>("child_process");
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else {
        child.kill("SIGTERM");
      }
    } catch {
      child.kill();
    }
  }

  async shutdown(): Promise<void> {
    for (const [id] of this.sessions) {
      await this.cancel({ sessionId: id });
    }
    this.sessions.clear();
    this.running = false;
    for (const listener of this.exitListeners) {
      listener();
    }
  }
}
