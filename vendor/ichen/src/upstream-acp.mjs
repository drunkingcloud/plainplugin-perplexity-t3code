import { spawn } from "node:child_process";
import { resolvePerplexityBin } from "./cli-helper.mjs";
import { JsonRpcPeer } from "./jsonrpc.mjs";

function debugLog(...args) {
  if (process.env.PERPLEXITY_ACP_DEBUG === "1") {
    process.stderr.write(`[perplexity-computer-acp:upstream] ${args.join(" ")}\n`);
  }
}

export function createUpstreamAcp(options = {}) {
  const resolveBinPath = options.resolveBinPath ?? (() => resolvePerplexityBin(options.binPath));
  const env = options.env ?? process.env;
  const spawnImpl = options.spawnImpl ?? spawn;
  const onRequest = options.onRequest ?? null;
  const onNotification = options.onNotification ?? null;
  const onExit = options.onExit ?? null;

  let child = null;
  let peer = null;
  let initPromise = null;
  let upstreamInitResult = null;
  let disposed = false;

  function resolveCommand() {
    if (options.command) {
      return { cmd: options.command, args: options.args ?? [] };
    }
    if (process.env.PERPLEXITY_ACP_UPSTREAM_CMD) {
      return { cmd: process.env.PERPLEXITY_ACP_UPSTREAM_CMD, args: [] };
    }
    return { cmd: resolveBinPath(), args: ["computer", "acp", "--stdio"] };
  }

  function terminate(target) {
    if (!target || target.pid == null || target.exitCode !== null || target.signalCode !== null) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          clearTimeout(killTimer);
          resolve();
        }
      };
      target.once("exit", done);
      target.once("error", done);
      try {
        target.kill("SIGTERM");
      } catch {
        done();
        return;
      }
      const killTimer = setTimeout(() => {
        if (target.exitCode === null && target.signalCode === null) {
          try {
            target.kill("SIGKILL");
          } catch {
            // Already dead.
          }
        }
        done();
      }, 1500);
      if (typeof killTimer.unref === "function") {
        killTimer.unref();
      }
    });
  }

  async function startFresh() {
    const { cmd, args } = resolveCommand();
    debugLog(`spawning ${cmd} ${args.join(" ")}`);
    const proc = spawnImpl(cmd, args, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child = proc;

    if (proc.stderr) {
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk) => {
        if (process.env.PERPLEXITY_ACP_DEBUG === "1") {
          process.stderr.write(`[upstream-stderr] ${chunk}`);
        }
      });
    }

    const rpc = new JsonRpcPeer(proc.stdout, proc.stdin, { label: "upstream-acp" });
    peer = rpc;

    if (onRequest) {
      rpc.onRequest("session/request_permission", (params, id) =>
        onRequest("session/request_permission", params, id),
      );
    }
    if (onNotification) {
      rpc.onAnyNotification((method, params) => {
        onNotification(method, params);
      });
    }

    proc.once("exit", (code, signal) => {
      debugLog(`upstream exited code=${code} signal=${signal}`);
      if (child === proc) {
        child = null;
        peer = null;
        initPromise = null;
        upstreamInitResult = null;
      }
      if (onExit) {
        onExit(code, signal);
      }
    });

    const spawnError = new Promise((_, reject) => {
      proc.once("error", reject);
    });

    const initCall = rpc.request(
      "initialize",
      {
        protocolVersion: 1,
        clientInfo: {
          name: "perplexity-computer-acp",
          version: "0.1.0",
        },
        clientCapabilities: {
          auth: { terminal: true },
        },
      },
      15_000,
    );

    initCall.catch(() => {});
    spawnError.catch(() => {});

    const result = await Promise.race([initCall, spawnError]);
    upstreamInitResult = result;
    return result;
  }

  return {
    getInitResult() {
      return upstreamInitResult;
    },

    async ensureStarted() {
      if (disposed) {
        throw new Error("Upstream ACP bridge has been disposed");
      }
      if (upstreamInitResult && peer && !peer.closed && child) {
        return upstreamInitResult;
      }
      if (!initPromise) {
        initPromise = startFresh().catch(async (err) => {
          const deadChild = child;
          const deadPeer = peer;
          child = null;
          peer = null;
          initPromise = null;
          upstreamInitResult = null;
          deadPeer?.close();
          await terminate(deadChild);
          throw err;
        });
      }
      return initPromise;
    },

    async request(method, params = {}, timeoutMs = 0) {
      await this.ensureStarted();
      if (!peer) {
        throw new Error("Upstream ACP peer is not running");
      }
      return peer.request(method, params, timeoutMs);
    },

    notify(method, params = {}) {
      if (!peer || peer.closed) {
        return;
      }
      peer.notify(method, params);
    },

    async restart() {
      const oldChild = child;
      const oldPeer = peer;
      child = null;
      peer = null;
      initPromise = null;
      upstreamInitResult = null;
      oldPeer?.close();
      try {
        oldChild?.stdin?.end();
      } catch {
        // Ignore.
      }
      await terminate(oldChild);
    },

    async dispose() {
      disposed = true;
      await this.restart();
    },
  };
}
