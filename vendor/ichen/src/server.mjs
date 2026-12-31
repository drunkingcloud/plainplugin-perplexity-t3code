import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliHelper } from "./cli-helper.mjs";
import { JsonRpcError, JsonRpcPeer } from "./jsonrpc.mjs";
import {
  buildModelsState,
  buildModesState,
  isMutatingToolKind,
  mergeAvailableCommands,
  mergeConfigOptions,
  parseLocalSlashCommand,
  preparePromptBlocks,
  sanitizeSessionParams,
  selectRejectOptionId,
} from "./session-enhancer.mjs";
import { createUpstreamAcp } from "./upstream-acp.mjs";

const VERSION = "0.1.0";

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDeviceConnected(state) {
  return state === "connected" || state === "online";
}

function formatPlan(plan) {
  return typeof plan === "string" ? plan || "active" : plan?.tier || "active";
}

function clearCommandsTimer(session) {
  if (session?.commandsFallbackTimer) {
    clearTimeout(session.commandsFallbackTimer);
    session.commandsFallbackTimer = null;
  }
}

function commandNameSet(commands) {
  const out = new Set();
  for (const cmd of commands) {
    if (isRecord(cmd) && typeof cmd.name === "string") {
      out.add(cmd.name.trim().toLowerCase());
    }
  }
  return out;
}

function hasNewCommandNames(prev, next) {
  const prevNames = commandNameSet(prev);
  for (const cmd of next) {
    if (isRecord(cmd) && typeof cmd.name === "string" && !prevNames.has(cmd.name.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function withTimeout(promise, ms, fallback) {
  let timer = null;
  return Promise.race([
    promise.finally(() => {
      if (timer) {
        clearTimeout(timer);
      }
    }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
      if (typeof timer.unref === "function") {
        timer.unref();
      }
    }),
  ]);
}

function isMissingCliError(err) {
  if (!err) {
    return false;
  }
  if (err.code === "ENOENT" || err.errCode === "ENOENT") {
    return true;
  }
  return /\bENOENT\b/.test(String(err.message || err.error || err || ""));
}

function missingCliError() {
  return new JsonRpcError(
    -32000,
    "Perplexity CLI (`perplexity`) is not installed. Use 'Sign in in terminal' (`perplexity-computer-acp --login`) or install it from https://releases.perplexity.ai/install.sh.",
    { reason: "signInRequired", recovery: "signIn" },
  );
}

function clientSupportsTerminalAuth(params) {
  if (!isRecord(params)) {
    return false;
  }
  if (params.clientCapabilities?.auth?.terminal === true) {
    return true;
  }
  if (params.clientCapabilities?._meta?.["terminal-auth"] === true) {
    return true;
  }
  if (params.capabilities?.auth?.terminal != null) {
    return true;
  }
  return false;
}

function extractCredits(usageData) {
  if (!isRecord(usageData)) {
    return null;
  }
  const candidates = [usageData.turn_credits, usageData.turnCredits, usageData.credits];
  for (const val of candidates) {
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

function sessionWebUrl(sessionId, upstreamResult) {
  if (isRecord(upstreamResult)) {
    if (typeof upstreamResult.webUrl === "string" && upstreamResult.webUrl.trim()) {
      return upstreamResult.webUrl.trim();
    }
    if (typeof upstreamResult._meta?.webUrl === "string" && upstreamResult._meta.webUrl.trim()) {
      return upstreamResult._meta.webUrl.trim();
    }
  }
  return `https://www.perplexity.ai/computer/tasks/${encodeURIComponent(sessionId)}`;
}

function formatJsonBlock(value) {
  return "```json\n" + JSON.stringify(value, null, 2) + "\n```";
}

function removeDirSafe(dirPath) {
  if (!dirPath) {
    return;
  }
  try {
    rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors.
  }
}

export function createAcpServer(options = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const cliHelper = options.cliHelper ?? createCliHelper();
  const baseCacheDir = options.cacheDir ?? null;

  const sessions = new Map();
  const pendingUpstreamCommands = new Map();
  let clientPeer = null;
  let disposed = false;

  const emitSessionUpdate = (sessionId, update) => {
    clientPeer?.notify("session/update", { sessionId, update });
  };

  const emitAgentText = (sessionId, text) => {
    emitSessionUpdate(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
  };

  const emitUsageUpdate = async (sessionId) => {
    try {
      const res = await cliHelper.getSessionUsage(sessionId);
      if (disposed || !res.ok || !res.data) {
        return;
      }
      const credits = extractCredits(res.data);
      if (credits === null) {
        return;
      }
      emitSessionUpdate(sessionId, {
        sessionUpdate: "usage_update",
        used: 0,
        size: 0,
        cost: { amount: credits, currency: "credits" },
      });
    } catch {
      // Never block or fail turns on usage lookup errors.
    }
  };

  const publishCommands = (sessionId, upstreamCommands = null) => {
    const session = sessions.get(sessionId);
    if (!session || disposed) {
      return;
    }
    if (Array.isArray(upstreamCommands)) {
      session.upstreamCommands = upstreamCommands;
    }
    const cachedSkills = typeof cliHelper.getCachedSkills === "function" ? cliHelper.getCachedSkills() : [];
    const mergedImmediate = mergeAvailableCommands(session.upstreamCommands, cachedSkills);
    emitSessionUpdate(sessionId, {
      sessionUpdate: "available_commands_update",
      availableCommands: mergedImmediate,
    });

    if (cachedSkills.length === 0) {
      void cliHelper
        .getSkills()
        .then((skills) => {
          if (disposed || !sessions.has(sessionId) || !Array.isArray(skills) || skills.length === 0) {
            return;
          }
          const current = sessions.get(sessionId);
          const mergedNext = mergeAvailableCommands(current.upstreamCommands, skills);
          if (hasNewCommandNames(mergedImmediate, mergedNext)) {
            emitSessionUpdate(sessionId, {
              sessionUpdate: "available_commands_update",
              availableCommands: mergedNext,
            });
          }
        })
        .catch(() => {
          // Ignore background skills fetch errors.
        });
    }
  };

  const handleUpstreamRequest = async (method, params) => {
    if (method === "session/request_permission") {
      const sessionId = isRecord(params) ? params.sessionId : null;
      const session = sessionId ? sessions.get(sessionId) : null;
      const kind = params?.toolCall?.kind;
      if (session && session.mode === "plan" && isMutatingToolKind(kind)) {
        const label = params?.toolCall?.title || kind;
        emitSessionUpdate(sessionId, {
          sessionUpdate: "agent_thought_chunk",
          content: {
            type: "text",
            text: `Plan mode blocked mutating action (${label}).`,
          },
        });
        const rejectId = selectRejectOptionId(params?.options);
        if (rejectId) {
          return { outcome: { outcome: "selected", optionId: rejectId } };
        }
        return { outcome: { outcome: "cancelled" } };
      }
      return clientPeer.request("session/request_permission", params);
    }
    throw new JsonRpcError(-32601, `Unsupported upstream request: ${method}`);
  };

  const handleUpstreamNotification = (method, params) => {
    if (method !== "session/update" || !isRecord(params)) {
      clientPeer?.notify(method, params);
      return;
    }
    const { sessionId, update } = params;
    if (!isRecord(update)) {
      clientPeer?.notify(method, params);
      return;
    }
    const session = typeof sessionId === "string" ? sessions.get(sessionId) : null;

    if (update.sessionUpdate === "config_option_update") {
      if (session && Array.isArray(update.configOptions)) {
        session.upstreamConfigOptions = update.configOptions;
      }
      emitSessionUpdate(sessionId, {
        ...update,
        configOptions: mergeConfigOptions(update.configOptions, session?.mode ?? "code"),
      });
      return;
    }

    if (update.sessionUpdate === "available_commands_update") {
      const incoming = Array.isArray(update.availableCommands) ? update.availableCommands : [];
      if (session) {
        session.sawUpstreamCommands = true;
        clearCommandsTimer(session);
        session.upstreamCommands = incoming;
        publishCommands(sessionId, incoming);
      } else if (typeof sessionId === "string") {
        pendingUpstreamCommands.set(sessionId, incoming);
      }
      return;
    }

    if (update.sessionUpdate === "session_info_update" && session) {
      if (typeof update.title === "string") {
        session.title = update.title;
      }
      if (typeof update.updatedAt === "string") {
        session.updatedAt = update.updatedAt;
      }
    }

    emitSessionUpdate(sessionId, update);
  };

  const upstream = (options.upstreamFactory ?? createUpstreamAcp)({
    resolveBinPath: () => cliHelper.binPath,
    onRequest: handleUpstreamRequest,
    onNotification: handleUpstreamNotification,
  });

  const upstreamRequest = async (method, params, timeoutMs) => {
    try {
      return await upstream.request(method, params, timeoutMs);
    } catch (err) {
      if (isMissingCliError(err)) {
        throw missingCliError();
      }
      throw err;
    }
  };

  const makeAttachmentDir = () => {
    const parent = baseCacheDir ?? tmpdir();
    return mkdtempSync(join(parent, "perplexity-acp-"));
  };

  const enrichSessionResult = async (sessionId, upstreamResult, initialMeta = {}) => {
    const existing = sessions.get(sessionId);
    const upstreamConfigOptions = Array.isArray(upstreamResult?.configOptions)
      ? upstreamResult.configOptions
      : existing?.upstreamConfigOptions ?? [];

    const queuedCommands = pendingUpstreamCommands.get(sessionId);
    if (queuedCommands !== undefined) {
      pendingUpstreamCommands.delete(sessionId);
    }
    const responseCommands = Array.isArray(upstreamResult?.availableCommands)
      ? upstreamResult.availableCommands
      : null;
    const initialCommands = queuedCommands ?? responseCommands ?? existing?.upstreamCommands ?? [];

    const session = existing ?? {
      sessionId,
      cwd: initialMeta.cwd ?? process.cwd(),
      systemPrompt: initialMeta.systemPrompt ?? null,
      additionalDirectories: initialMeta.additionalDirectories ?? [],
      mode: initialMeta.mode ?? "code",
      promptCount: initialMeta.promptCount ?? 0,
      webUrl: sessionWebUrl(sessionId, upstreamResult),
      title: initialMeta.title ?? null,
      updatedAt: null,
      upstreamConfigOptions,
      upstreamCommands: initialCommands,
      sawUpstreamCommands: initialCommands.length > 0,
      commandsFallbackTimer: null,
      currentModelId: null,
      attachmentDir: makeAttachmentDir(),
    };

    if (existing && initialCommands.length > 0) {
      session.upstreamCommands = initialCommands;
      session.sawUpstreamCommands = true;
    }
    session.upstreamConfigOptions = upstreamConfigOptions;
    if (typeof upstreamResult?.webUrl === "string" && upstreamResult.webUrl.trim()) {
      session.webUrl = upstreamResult.webUrl.trim();
    }
    sessions.set(sessionId, session);

    const hasUpstreamModelSelect = session.upstreamConfigOptions.some(
      (opt) => isRecord(opt) && opt.category === "model" && opt.type === "select",
    );
    let catalogModels = typeof cliHelper.getCachedModels === "function" ? cliHelper.getCachedModels() : [];
    if (catalogModels.length === 0) {
      try {
        catalogModels = hasUpstreamModelSelect
          ? await withTimeout(cliHelper.getModels().catch(() => []), 2500, [])
          : await cliHelper.getModels();
      } catch {
        catalogModels = [];
      }
    }

    const configOptions = mergeConfigOptions(session.upstreamConfigOptions, session.mode);
    const modes = buildModesState(session.mode);
    const models = buildModelsState(catalogModels, session.upstreamConfigOptions, session.currentModelId);
    if (models?.currentModelId) {
      session.currentModelId = models.currentModelId;
    }

    const result = {
      ...(isRecord(upstreamResult) ? upstreamResult : {}),
      sessionId,
      configOptions,
      modes,
      ...(models ? { models } : {}),
    };

    clearCommandsTimer(session);
    if (session.sawUpstreamCommands) {
      publishCommands(sessionId);
    } else {
      session.commandsFallbackTimer = setTimeout(() => {
        session.commandsFallbackTimer = null;
        if (!disposed && sessions.has(sessionId) && !session.sawUpstreamCommands) {
          publishCommands(sessionId);
        }
      }, 500);
      if (typeof session.commandsFallbackTimer.unref === "function") {
        session.commandsFallbackTimer.unref();
      }
    }
    return result;
  };

  const setLocalMode = (sessionId, mode) => {
    const session = sessions.get(sessionId);
    if (!session) {
      throw new JsonRpcError(-32004, `Unknown session: ${sessionId}`);
    }
    const nextMode = mode === "plan" ? "plan" : "code";
    session.mode = nextMode;
    emitSessionUpdate(sessionId, {
      sessionUpdate: "current_mode_update",
      currentModeId: nextMode,
    });
    const configOptions = mergeConfigOptions(session.upstreamConfigOptions, session.mode);
    emitSessionUpdate(sessionId, {
      sessionUpdate: "config_option_update",
      configOptions,
    });
    return configOptions;
  };

  const handleLocalSlashCommand = async (session, cmd) => {
    const { sessionId } = session;
    switch (cmd.name) {
      case "status": {
        const [account, device] = await Promise.all([
          cliHelper.getAccountStatus(),
          cliHelper.getDeviceStatus(),
        ]);
        const lines = [
          `**Session**: \`${sessionId}\``,
          `**Mode**: \`${session.mode}\``,
          `**Web URL**: ${session.webUrl}`,
          `**Account**: ${account.ok && account.data?.signed_in ? `${account.data.email || "signed in"} (${formatPlan(account.data.capabilities?.plan)})` : "signed out"}`,
          `**Device**: ${device.ok ? device.data?.state || "unknown" : device.error || "unavailable"}`,
        ];
        emitAgentText(sessionId, lines.join("\n"));
        return { stopReason: "end_turn" };
      }
      case "usage": {
        const [acctUsage, sessUsage] = await Promise.all([
          cliHelper.getAccountUsage(),
          cliHelper.getSessionUsage(sessionId),
        ]);
        const sections = [];
        if (acctUsage.ok && acctUsage.data) {
          sections.push(`**Account Usage**\n${formatJsonBlock(acctUsage.data)}`);
        } else {
          sections.push(`**Account Usage**: ${acctUsage.error || "unavailable"}`);
        }
        if (sessUsage.ok && sessUsage.data) {
          sections.push(`**Session Usage**\n${formatJsonBlock(sessUsage.data)}`);
          const credits = extractCredits(sessUsage.data);
          if (credits !== null) {
            emitSessionUpdate(sessionId, {
              sessionUpdate: "usage_update",
              used: 0,
              size: 0,
              cost: { amount: credits, currency: "credits" },
            });
          }
        } else {
          sections.push(`**Session Usage**: ${sessUsage.error || "unavailable"}`);
        }
        emitAgentText(sessionId, sections.join("\n\n"));
        return { stopReason: "end_turn" };
      }
      case "open": {
        emitAgentText(sessionId, `Session web page: ${session.webUrl}`);
        return { stopReason: "end_turn" };
      }
      case "diff": {
        const diffRes = await cliHelper.getSessionDiff(sessionId);
        if (!diffRes.ok) {
          emitAgentText(sessionId, `Could not load session diff: ${diffRes.error || "unavailable"}`);
        } else if (!diffRes.stdout.trim()) {
          emitAgentText(sessionId, "No diff recorded for this session.");
        } else {
          emitAgentText(sessionId, "```diff\n" + diffRes.stdout.trim() + "\n```");
        }
        return { stopReason: "end_turn" };
      }
      case "prs": {
        const prsRes = await cliHelper.getSessionPrs(sessionId);
        if (!prsRes.ok) {
          emitAgentText(sessionId, `Could not load pull requests: ${prsRes.error || "unavailable"}`);
        } else {
          emitAgentText(sessionId, `**Pull Requests**\n${formatJsonBlock(prsRes.data ?? [])}`);
        }
        return { stopReason: "end_turn" };
      }
      case "devices": {
        const devicesRes = await cliHelper.listDevices();
        if (!devicesRes.ok) {
          emitAgentText(sessionId, `Could not list devices: ${devicesRes.error || "unavailable"}`);
        } else {
          emitAgentText(sessionId, `**Devices**\n${formatJsonBlock(devicesRes.data ?? [])}`);
        }
        return { stopReason: "end_turn" };
      }
      case "plan": {
        const arg = cmd.args.toLowerCase();
        const nextMode =
          arg === "on" || arg === "true" || arg === "plan"
            ? "plan"
            : arg === "off" || arg === "false" || arg === "code" || arg === "default"
              ? "code"
              : session.mode === "plan"
                ? "code"
                : "plan";
        setLocalMode(sessionId, nextMode);
        emitAgentText(
          sessionId,
          nextMode === "plan"
            ? "Plan mode enabled (read-only; mutating permission requests are automatically declined)."
            : "Plan mode disabled (default full mode).",
        );
        return { stopReason: "end_turn" };
      }
      case "rename": {
        if (!cmd.args) {
          emitAgentText(sessionId, "Usage: `/rename <new title>`");
          return { stopReason: "end_turn" };
        }
        const renameRes = await cliHelper.renameSession(sessionId, cmd.args);
        if (!renameRes.ok) {
          emitAgentText(sessionId, `Could not rename session: ${renameRes.error || "failed"}`);
        } else {
          session.title = cmd.args;
          emitSessionUpdate(sessionId, {
            sessionUpdate: "session_info_update",
            title: cmd.args,
          });
          emitAgentText(sessionId, `Renamed session to: ${cmd.args}`);
        }
        return { stopReason: "end_turn" };
      }
      default:
        return null;
    }
  };

  clientPeer = new JsonRpcPeer(input, output, { label: "client" });

  clientPeer.onRequest("initialize", async (params) => {
    let upstreamInit = null;
    try {
      upstreamInit = await upstream.ensureStarted();
    } catch (err) {
      if (process.env.PERPLEXITY_ACP_DEBUG === "1") {
        process.stderr.write(
          `[perplexity-computer-acp] upstream initialize skipped: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
    }
    if (upstreamInit) {
      void cliHelper.getModels().catch(() => {});
      void cliHelper.getSkills().catch(() => {});
    }
    const version = upstreamInit?.agentInfo?.version || VERSION;
    const authMethods = [];
    if (clientSupportsTerminalAuth(params)) {
      authMethods.push({
        id: "perplexity-terminal-login",
        name: "Sign in in terminal",
        description: "Sign in to your Perplexity account and connect this device in an editor terminal.",
        type: "terminal",
        args: ["--login"],
      });
    }
    authMethods.push({
      id: "perplexity-cli-auth",
      name: "Use existing Perplexity CLI sign-in",
      description: "Verify the saved Perplexity CLI sign-in and connect this device.",
      type: "agent",
    });

    // Return strict ACP v1 shape (NO top-level `info` key, which T3 treats as ACP v2).
    return {
      protocolVersion: 1,
      agentInfo: {
        name: "perplexity-computer",
        title: "Perplexity Computer",
        version,
      },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: {
          image: true,
          audio: false,
          embeddedContext: true,
        },
        sessionCapabilities: {
          list: {},
          resume: {},
          fork: {},
          delete: {},
          close: {},
          additionalDirectories: {},
        },
        auth: {
          logout: {},
        },
      },
      authMethods,
    };
  });

  clientPeer.onRequest("authenticate", async (params) => {
    const methodId = isRecord(params) ? params.methodId : null;
    if (methodId !== "perplexity-cli-auth") {
      throw new JsonRpcError(-32602, `Unknown authentication method: ${String(methodId)}`, {
        reason: "invalidParams",
      });
    }
    const status = await cliHelper.getAccountStatus();
    if (!status.ok && isMissingCliError(status)) {
      throw missingCliError();
    }
    if (!status.ok || status.data?.signed_in !== true) {
      throw new JsonRpcError(
        -32000,
        "Not signed in to Perplexity. Run `perplexity login` or use 'Sign in in terminal'.",
        { reason: "signInRequired", recovery: "signIn" },
      );
    }
    const device = await cliHelper.getDeviceStatus();
    if (!device.ok || !isDeviceConnected(device.data?.state)) {
      await cliHelper.connectDevice();
    }
    cliHelper.clearCaches();
    await upstream.restart();
    return {};
  });

  clientPeer.onRequest("logout", async () => {
    await cliHelper.logout();
    cliHelper.clearCaches();
    for (const session of sessions.values()) {
      clearCommandsTimer(session);
      removeDirSafe(session.attachmentDir);
    }
    sessions.clear();
    await upstream.restart();
    return {};
  });

  clientPeer.onRequest("session/new", async (params) => {
    const { upstreamParams, extracted } = sanitizeSessionParams(params);
    const upstreamResult = await upstreamRequest("session/new", upstreamParams);
    const sessionId = upstreamResult?.sessionId;
    if (typeof sessionId !== "string" || !sessionId) {
      throw new JsonRpcError(-32603, "Upstream session/new did not return a sessionId");
    }
    return enrichSessionResult(sessionId, upstreamResult, {
      cwd: upstreamParams.cwd,
      systemPrompt: extracted.systemPrompt,
      additionalDirectories: extracted.additionalDirectories,
      mode: "code",
      promptCount: 0,
    });
  });

  clientPeer.onRequest("session/load", async (params) => {
    const { upstreamParams, extracted } = sanitizeSessionParams(params);
    const upstreamResult = await upstreamRequest("session/load", upstreamParams);
    const sessionId = upstreamResult?.sessionId ?? upstreamParams.sessionId;
    return enrichSessionResult(sessionId, upstreamResult, {
      cwd: upstreamParams.cwd,
      systemPrompt: extracted.systemPrompt,
      additionalDirectories: extracted.additionalDirectories,
      mode: "code",
      promptCount: 1,
    });
  });

  clientPeer.onRequest("session/resume", async (params) => {
    const { upstreamParams, extracted } = sanitizeSessionParams(params);
    const upstreamResult = await upstreamRequest("session/resume", upstreamParams);
    const sessionId = upstreamResult?.sessionId ?? upstreamParams.sessionId;
    return enrichSessionResult(sessionId, upstreamResult, {
      cwd: upstreamParams.cwd,
      systemPrompt: extracted.systemPrompt,
      additionalDirectories: extracted.additionalDirectories,
      mode: "code",
      promptCount: 1,
    });
  });

  clientPeer.onRequest("session/list", async (params) => {
    return upstreamRequest("session/list", params ?? {});
  });

  clientPeer.onRequest("session/fork", async (params) => {
    const sourceSessionId = isRecord(params) ? params.sessionId : null;
    if (typeof sourceSessionId !== "string" || !sourceSessionId.trim()) {
      throw new JsonRpcError(-32602, "session/fork requires a sessionId", { reason: "invalidParams" });
    }
    const source = sessions.get(sourceSessionId);
    const forkedSessionId = await cliHelper.forkThread(sourceSessionId);
    const cwd = (isRecord(params) && typeof params.cwd === "string" && params.cwd) || source?.cwd || process.cwd();
    const upstreamResult = await upstreamRequest("session/resume", {
      sessionId: forkedSessionId,
      cwd,
      mcpServers: [],
    });
    return enrichSessionResult(forkedSessionId, upstreamResult, {
      cwd,
      systemPrompt: null,
      additionalDirectories: source?.additionalDirectories ?? [],
      mode: source?.mode ?? "code",
      promptCount: 1,
    });
  });

  clientPeer.onRequest("session/delete", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    if (typeof sessionId !== "string" || !sessionId.trim()) {
      throw new JsonRpcError(-32602, "session/delete requires a sessionId", { reason: "invalidParams" });
    }
    const session = sessions.get(sessionId);
    const isUnprompted = session && session.promptCount === 0;
    try {
      await upstream.request("session/close", { sessionId }, 5_000);
    } catch {
      // Best-effort close before delete.
    }
    if (session) {
      clearCommandsTimer(session);
      removeDirSafe(session.attachmentDir);
      sessions.delete(sessionId);
    }
    pendingUpstreamCommands.delete(sessionId);
    if (isUnprompted) {
      return {};
    }
    const res = await cliHelper.deleteSession(sessionId);
    if (!res.ok) {
      throw new JsonRpcError(-32603, res.error || `Failed to delete session ${sessionId}`);
    }
    return {};
  });

  clientPeer.onRequest("session/close", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        clearCommandsTimer(session);
        removeDirSafe(session.attachmentDir);
        sessions.delete(sessionId);
      }
      pendingUpstreamCommands.delete(sessionId);
    }
    return upstreamRequest("session/close", params ?? {});
  });

  clientPeer.onRequest("session/set_config_option", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    const configId = isRecord(params) ? params.configId : null;
    const value = isRecord(params) ? params.value : undefined;
    if (typeof sessionId !== "string" || typeof configId !== "string") {
      throw new JsonRpcError(-32602, "session/set_config_option requires sessionId and configId", {
        reason: "invalidParams",
      });
    }
    if (configId === "mode") {
      const configOptions = setLocalMode(sessionId, value);
      return { configOptions };
    }
    const res = await upstreamRequest("session/set_config_option", params);
    const session = sessions.get(sessionId);
    if (session) {
      if (Array.isArray(res?.configOptions)) {
        session.upstreamConfigOptions = res.configOptions;
      }
      const matched = session.upstreamConfigOptions.find((opt) => isRecord(opt) && opt.id === configId);
      if (matched?.category === "model" && typeof value === "string") {
        session.currentModelId = value;
      }
    }
    return {
      ...(isRecord(res) ? res : {}),
      configOptions: mergeConfigOptions(
        Array.isArray(res?.configOptions) ? res.configOptions : session?.upstreamConfigOptions ?? [],
        session?.mode ?? "code",
      ),
    };
  });

  clientPeer.onRequest("session/set_mode", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    const modeId = isRecord(params) ? params.modeId : null;
    if (typeof sessionId !== "string" || typeof modeId !== "string") {
      throw new JsonRpcError(-32602, "session/set_mode requires sessionId and modeId", {
        reason: "invalidParams",
      });
    }
    setLocalMode(sessionId, modeId);
    return {};
  });

  clientPeer.onRequest("session/set_model", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    const modelId = isRecord(params) ? params.modelId : null;
    if (typeof sessionId !== "string" || typeof modelId !== "string") {
      throw new JsonRpcError(-32602, "session/set_model requires sessionId and modelId", {
        reason: "invalidParams",
      });
    }
    const session = sessions.get(sessionId);
    const modelOpt = session?.upstreamConfigOptions?.find(
      (opt) => isRecord(opt) && opt.category === "model",
    );
    const configId = modelOpt?.id || "model";
    const res = await upstreamRequest("session/set_config_option", {
      sessionId,
      configId,
      value: modelId,
    });
    if (session) {
      session.currentModelId = modelId;
      if (Array.isArray(res?.configOptions)) {
        session.upstreamConfigOptions = res.configOptions;
      }
      emitSessionUpdate(sessionId, {
        sessionUpdate: "config_option_update",
        configOptions: mergeConfigOptions(session.upstreamConfigOptions, session.mode),
      });
    }
    return {};
  });

  clientPeer.onRequest("session/prompt", async (params) => {
    const sessionId = isRecord(params) ? params.sessionId : null;
    if (typeof sessionId !== "string") {
      throw new JsonRpcError(-32602, "session/prompt requires sessionId", { reason: "invalidParams" });
    }
    const session = sessions.get(sessionId) ?? {
      sessionId,
      cwd: process.cwd(),
      systemPrompt: null,
      additionalDirectories: [],
      mode: "code",
      promptCount: 1,
      webUrl: sessionWebUrl(sessionId),
      title: null,
      updatedAt: null,
      upstreamConfigOptions: [],
      upstreamCommands: [],
      currentModelId: null,
      attachmentDir: makeAttachmentDir(),
    };
    sessions.set(sessionId, session);

    const localCmd = parseLocalSlashCommand(params.prompt);
    if (localCmd) {
      return handleLocalSlashCommand(session, localCmd);
    }

    const preparedPrompt = preparePromptBlocks({
      prompt: params.prompt,
      sessionState: session,
      attachmentDir: session.attachmentDir,
    });

    session.promptCount += 1;
    session.systemPrompt = null;
    session.additionalDirectories = [];

    const response = await upstreamRequest("session/prompt", {
      ...params,
      prompt: preparedPrompt,
    });

    void emitUsageUpdate(sessionId);
    return response;
  });

  clientPeer.onNotification("session/cancel", (params) => {
    upstream.notify("session/cancel", params ?? {});
  });

  const dispose = async () => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const session of sessions.values()) {
      clearCommandsTimer(session);
      removeDirSafe(session.attachmentDir);
    }
    sessions.clear();
    pendingUpstreamCommands.clear();
    clientPeer?.close();
    await upstream.dispose();
  };

  clientPeer.onClose(() => {
    void dispose();
  });

  return {
    peer: clientPeer,
    upstream,
    sessions,
    dispose,
  };
}
