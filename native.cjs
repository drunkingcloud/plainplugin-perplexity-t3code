// One isolated IchenDEV server per native session. Closing a timed-out probe
// cannot terminate an unrelated conversation. Keep vendor/ichen unmodified.
const { PassThrough } = require("node:stream");
const { JsonRpcPeer } = require("./vendor/ichen/src/jsonrpc.mjs");
const { createAcpServer } = require("./vendor/ichen/src/server.mjs");
const { createCliHelper } = require("./vendor/ichen/src/cli-helper.mjs");
const { buildModelsState } = require("./vendor/ichen/src/session-enhancer.mjs");
// Windows CLI may leave a completed request queued until another input arrives.
// One workspace-scoped, read-only request. Never submit a second prompt.
async function withWake(request, work, cwd, delay = 1500) {
  const timer = setTimeout(() => {
    void request("session/list", { cwd }, 8000).catch(() => {});
  }, delay);
  try {
    return await work();
  } finally {
    clearTimeout(timer);
  }
}

function native(client, options = {}) {
  const input = new PassThrough(),
    output = new PassThrough();
  const cliHelper = options.cliHelper ?? createCliHelper();
  const server = createAcpServer({ ...options, cliHelper, input, output });
  const peer = new JsonRpcPeer(output, input, { label: "native" });
  let active = false,
    disposed = false;
  let cwd,
    config = [];
  const remember = (r) => {
    if (r?.configOptions) config = r.configOptions;
    return r;
  };
  const wake = (work) =>
    process.platform === "win32" && !options.upstreamFactory
      ? withWake((...args) => peer.request(...args), work, cwd)
      : work();
  const queue = [];
  peer.onAnyNotification((method, params) => {
    if (disposed) return;
    if (active) client.notify(method, params);
    else queue.push([method, params]);
  });
  peer.onRequest("session/request_permission", (params) => {
    if (!active || disposed) return { outcome: { outcome: "cancelled" } };
    return client.request("session/request_permission", params);
  });
  return {
    async open(init, method, params, timeout) {
      await peer.request("initialize", init, timeout);
      cwd = params.cwd;
      if (method === "session/load") {
        const { canonical, uuid } = require("./store.cjs");
        const scope = canonical(cwd);
        if (!uuid(params.sessionId)) throw Error("Invalid session ID");
        let cursor,
          found = false;
        for (let i = 0; i < 20; i++) {
          const page = await wake(() =>
            peer.request("session/list", { cwd, cursor }, timeout),
          );
          found = page.sessions?.some(
            (s) =>
              s.sessionId === params.sessionId && canonical(s.cwd) === scope,
          );
          if (found || !page.nextCursor) break;
          cursor = page.nextCursor;
        }
        if (!found) throw Error("会话不在当前项目列表中，未加载");
      }
      const result = remember(
        await wake(() => peer.request(method, params, timeout)),
      );
      // The CLI's "default" omits thought_level, so T3 cannot render
      // per-model efforts. Select its own advertised default for new chats.
      if (
        method === "session/new" &&
        config.some(
          (x) => x.category === "model" && x.currentValue === "default",
        ) &&
        !config.some((x) => x.category === "thought_level")
      ) {
        const catalog = cliHelper.getCachedModels?.() || [];
        const preferred = catalog.find((m) => m.isDefault)?.description || "";
        const first = catalog.find(
          (m) => m.efforts.length && preferred.startsWith(m.name + " ·"),
        );
        if (
          first &&
          result.models?.availableModels.some((m) => m.modelId === first.id)
        ) {
          const selected = remember(
            await wake(() =>
              peer.request(
                "session/set_config_option",
                {
                  sessionId: result.sessionId,
                  configId: "model",
                  value: first.id,
                },
                timeout,
              ),
            ),
          );
          result.configOptions = selected.configOptions;
          result.models = buildModelsState(catalog, config, first.id);
        }
      }
      return result;
    },
    activate() {
      active = true;
      for (const [method, params] of queue) client.notify(method, params);
      queue.length = 0;
    },
    request(method, params) {
      if (
        method === "session/set_config_option" &&
        ["effort", "reasoning_effort"].includes(params.configId)
      ) {
        const effort = config.find((o) => o.category === "thought_level");
        if (effort) params = { ...params, configId: effort.id };
      }
      return wake(() =>
        peer.request(method, params, method === "session/prompt" ? 0 : 15000),
      ).then(remember);
    },
    cancel(params) {
      peer.notify("session/cancel", params);
    },
    async close() {
      disposed = true;
      peer.close();
      await server.dispose();
      input.destroy();
      output.destroy();
    },
  };
}
module.exports = { native, withWake };
