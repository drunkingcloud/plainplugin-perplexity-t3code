import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { JsonRpcPeer } from "./jsonrpc.mjs";

const CACHE_TTL_MS = 60_000;
const MODELS_RETRY_DELAY_MS = 1_500;

export function resolvePerplexityBin(explicitPath) {
  if (explicitPath) {
    return explicitPath;
  }
  if (process.env.PERPLEXITY_BIN) {
    return process.env.PERPLEXITY_BIN;
  }
  const candidates =
    process.platform === "win32"
      ? [
          process.env.LOCALAPPDATA
            ? join(process.env.LOCALAPPDATA, "perplexity", "cli", "current", "perplexity.exe")
            : null,
          join(homedir(), "AppData", "Local", "perplexity", "cli", "current", "perplexity.exe"),
        ].filter(Boolean)
      : [join(homedir(), ".local", "bin", "perplexity")];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === "win32" ? "perplexity.exe" : "perplexity";
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function readCatalogEntries(raw, idKey) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = typeof entry[idKey] === "string" ? entry[idKey].trim() : "";
    if (!id) {
      continue;
    }
    const efforts = Array.isArray(entry.efforts)
      ? entry.efforts.filter((item) => typeof item === "string" && item.trim().length > 0)
      : [];
    const defaultEffort =
      typeof entry.default_effort === "string" && entry.default_effort.trim().length > 0
        ? entry.default_effort
        : typeof entry.defaultEffort === "string" && entry.defaultEffort.trim().length > 0
          ? entry.defaultEffort
          : null;
    out.push({
      id,
      name:
        typeof entry.label === "string" && entry.label.trim().length > 0
          ? entry.label.trim()
          : typeof entry.name === "string" && entry.name.trim().length > 0
            ? entry.name.trim()
            : id,
      description: typeof entry.description === "string" ? entry.description : null,
      isDefault: entry.default === true,
      efforts,
      defaultEffort,
    });
  }
  return out;
}

function parseModelsPayload(data) {
  if (!isRecord(data)) {
    return [];
  }
  const modes = readCatalogEntries(data.modes, "mode");
  const models = readCatalogEntries(data.models, "model");
  const seen = new Set();
  const combined = [];
  for (const item of [...modes, ...models]) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    combined.push(item);
  }
  return combined;
}

function parseSkillsPayload(data) {
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.skills) ? data.skills : [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue;
    }
    const rawName = typeof entry.name === "string" ? entry.name.trim() : typeof entry.id === "string" ? entry.id.trim() : "";
    if (!rawName) {
      continue;
    }
    const key = rawName.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      name: rawName,
      description: typeof entry.description === "string" ? entry.description.trim() : "",
    });
  }
  return out;
}

function terminateChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }, 1500);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

export function createCliHelper(options = {}) {
  const getBinPath = () => resolvePerplexityBin(options.binPath);
  const execFileImpl = options.execFileImpl ?? execFile;
  const spawnImpl = options.spawnImpl ?? spawn;
  const env = options.env ?? process.env;
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  const retryDelayMs = options.retryDelayMs ?? MODELS_RETRY_DELAY_MS;

  let modelsCache = null;
  let modelsInFlight = null;
  let skillsCache = null;
  let skillsInFlight = null;

  function runRaw(args, timeoutMs = 15_000) {
    return new Promise((resolve) => {
      execFileImpl(
        getBinPath(),
        args,
        {
          env,
          timeout: timeoutMs,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          const outText = typeof stdout === "string" ? stdout : stdout?.toString("utf8") ?? "";
          const errText = typeof stderr === "string" ? stderr : stderr?.toString("utf8") ?? "";
          if (!err) {
            resolve({ ok: true, stdout: outText, stderr: errText, exitCode: 0, error: null, errCode: null });
            return;
          }
          const exitCode = typeof err.code === "number" ? err.code : 1;
          const errCode = typeof err.code === "string" ? err.code : null;
          resolve({
            ok: false,
            stdout: outText,
            stderr: errText,
            exitCode,
            errCode,
            error: err.message || errText.trim() || `Exit code ${exitCode}`,
          });
        },
      );
    });
  }

  async function runJson(args, timeoutMs = 15_000) {
    const fullArgs = ["--non-interactive", ...args];
    if (!fullArgs.includes("--json")) {
      fullArgs.push("--json");
    }
    const res = await runRaw(fullArgs, timeoutMs);
    const data = parseJsonSafe(res.stdout);
    if (res.ok) {
      return { ok: true, data, error: null, exitCode: 0, errCode: null };
    }
    const errorMessage =
      isRecord(data) && typeof data.error === "string" ? data.error : res.error;
    const errorCode = isRecord(data) && typeof data.code === "string" ? data.code : null;
    return {
      ok: false,
      data,
      error: errorMessage,
      code: errorCode,
      exitCode: res.exitCode,
      errCode: res.errCode,
    };
  }

  async function fetchModelsWithRetry(canRetry) {
    const res = await runJson(["computer", "models", "--json", "--efforts"], 15_000);
    if (!res.ok) {
      if (res.exitCode === 7 && canRetry) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        return fetchModelsWithRetry(false);
      }
      return [];
    }
    return parseModelsPayload(res.data);
  }

  return {
    get binPath() {
      return getBinPath();
    },
    runJson,
    runText: async (args, timeoutMs = 15_000) => runRaw(["--non-interactive", ...args], timeoutMs),

    async getAccountStatus() {
      return runJson(["account", "status", "--json"], 10_000);
    },

    async getDeviceStatus() {
      return runJson(["device", "status", "--json"], 10_000);
    },

    async listDevices() {
      return runJson(["device", "list", "--json"], 10_000);
    },

    async connectDevice(cwd) {
      const args = ["device", "connect"];
      if (cwd) {
        args.push("--cwd", cwd);
      }
      return runRaw(["--non-interactive", ...args], 15_000);
    },

    async getModels(force = false) {
      const now = Date.now();
      if (!force && modelsCache && now - modelsCache.at < cacheTtlMs) {
        return modelsCache.value;
      }
      if (modelsInFlight) {
        return modelsInFlight;
      }
      modelsInFlight = fetchModelsWithRetry(true)
        .then((models) => {
          if (models.length > 0) {
            modelsCache = { at: Date.now(), value: models };
          }
          return models;
        })
        .finally(() => {
          modelsInFlight = null;
        });
      return modelsInFlight;
    },

    async getSkills(force = false) {
      const now = Date.now();
      if (!force && skillsCache && now - skillsCache.at < cacheTtlMs) {
        return skillsCache.value;
      }
      if (skillsInFlight) {
        return skillsInFlight;
      }
      skillsInFlight = runJson(["computer", "skills", "--json"], 8_000)
        .then((res) => {
          const skills = res.ok ? parseSkillsPayload(res.data) : [];
          if (res.ok) {
            skillsCache = { at: Date.now(), value: skills };
          }
          return skills;
        })
        .finally(() => {
          skillsInFlight = null;
        });
      return skillsInFlight;
    },

    async getAccountUsage() {
      return runJson(["computer", "usage", "--json"], 10_000);
    },

    async getSessionUsage(sessionId) {
      return runJson(["computer", "session", "usage", sessionId, "--json"], 3_000);
    },

    async getSessionDiff(sessionId) {
      return runRaw(["--non-interactive", "computer", "session", "diff", sessionId], 10_000);
    },

    async getSessionPrs(sessionId) {
      return runJson(["computer", "session", "prs", sessionId, "--json"], 10_000);
    },

    async renameSession(sessionId, title) {
      return runJson(["computer", "session", "rename", sessionId, "--title", title, "--json"], 10_000);
    },

    async deleteSession(sessionId) {
      return runJson(["computer", "session", "delete", sessionId, "--yes", "--json"], 15_000);
    },

    async logout() {
      return runJson(["logout", "--json"], 15_000);
    },

    async forkThread(sessionId) {
      const child = spawnImpl(getBinPath(), ["computer", "app-server", "--stdio"], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      if (child.stderr) {
        child.stderr.resume();
      }
      const peer = new JsonRpcPeer(child.stdout, child.stdin, { label: "app-server" });
      try {
        await peer.request(
          "initialize",
          {
            protocolVersion: 1,
            clientInfo: { name: "perplexity-computer-acp", version: "0.1.0" },
          },
          10_000,
        );
        peer.notify("initialized", {});
        const result = await peer.request("thread/fork", { taskId: sessionId }, 30_000);
        const forkedId =
          result?.thread?.taskId ??
          result?.thread?.id ??
          result?.taskId ??
          result?.threadId ??
          null;
        if (typeof forkedId !== "string" || !forkedId.trim()) {
          throw new Error("Perplexity app-server thread/fork did not return a forked thread ID.");
        }
        return forkedId.trim();
      } finally {
        peer.close();
        try {
          child.stdin?.end();
        } catch {
          // Ignore.
        }
        terminateChild(child);
      }
    },

    clearCaches() {
      modelsCache = null;
      skillsCache = null;
    },

    getCachedModels() {
      return modelsCache ? modelsCache.value : [];
    },

    getCachedSkills() {
      return skillsCache ? skillsCache.value : [];
    },
  };
}
