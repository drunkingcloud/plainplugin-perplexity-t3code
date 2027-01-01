// One isolated IchenDEV server per native session. Closing a timed-out probe
// cannot terminate an unrelated conversation. Keep vendor/ichen unmodified.
const { PassThrough } = require("node:stream");
const { JsonRpcPeer } = require("./vendor/ichen/src/jsonrpc.mjs");
const { createAcpServer } = require("./vendor/ichen/src/server.mjs");
const { createUpstreamAcp } = require("./vendor/ichen/src/upstream-acp.mjs");
const { checkPromptBudget } = require("./prompt-budget.cjs");
const { cliHelper: createCliHelper } = require("./cli.cjs");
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
  const useBinding = !options.upstreamFactory || options.bindingDir !== undefined;
  let firstTurn;
  // Inspect the final blocks after Ichen adds Plan, workspace and image text.
  // Never retry an upstream request, even if its outcome is unknown.
  const upstreamFactory = (config) => {
    if(options.beta)config.env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^T3(?:CODE|_)|^MCP_/i.test(k)));
    const upstream = (options.upstreamFactory ?? createUpstreamAcp)(config);
    const request = upstream.request.bind(upstream);
    upstream.request = async (method, params, timeout) => {
      if (method === "session/prompt") {
        try {
          checkPromptBudget(params.prompt);
        } catch (error) {
          // Ichen consumes first-turn metadata before calling upstream.request.
          const session = server.sessions.get(params.sessionId);
          if (firstTurn && session === firstTurn.session && session.promptCount === 1)
            Object.assign(session, firstTurn.initial);
          else if (session?.promptCount > 0) session.promptCount--;
          throw error;
        }
        firstTurn = undefined;
      }
      return request(method, params, timeout);
    };
    return upstream;
  };
  const server = createAcpServer({ ...options, cliHelper, input, output, upstreamFactory });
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
  let bound, id, capture;
  peer.onAnyNotification((method, params) => {
    if (disposed) return;
    const u = params?.update;
    if(capture){
      if(params?.sessionId===id && u?.sessionUpdate==="agent_message_chunk" && u.content?.type==="text"){
        if(capture.text.length+u.content.text.length>16000)capture.bad=true;
        else capture.text+=u.content.text;
      }
      if(u?.sessionUpdate==="tool_call" || u?.sessionUpdate==="tool_call_update")capture.bad=true;
      return;
    }
    if (
      u?.sessionUpdate === "available_commands_update" &&
      Array.isArray(u.availableCommands) &&
      !u.availableCommands.some((c) => c.name === "backend")
    )
      u.availableCommands.push({
        name: "backend",
        description: "查看桥接版本、后端和 MCP 状态",
      });
    if (active) client.notify(method, params);
    else queue.push([method, params]);
  });
  peer.onRequest("session/request_permission", async (params) => {
    const denied = { outcome: { outcome: "cancelled" } };
    if(capture){capture.bad=true;return denied;}
    if (!active || disposed || params.sessionId !== id) return denied;
    try {
      const r = await client.request("session/request_permission", params);
      if (
        !disposed &&
        r?.outcome?.outcome === "selected" &&
        params.options?.some((o) => o.optionId === r.outcome.optionId)
      )
        return r;
    } catch {}
    return denied;
  });
  return {
    async open(init, method, params, timeout) {
      await peer.request("initialize", init, timeout);
      cwd = params.cwd;
      const restoring = method === "session/load" || method === "session/resume";
      if (useBinding && restoring)
        bound = require("./store.cjs").binding(params.sessionId, cwd, options.bindingDir);
      // The CLI list may omit valid ACP IDs. A validated local binding
      // establishes workspace ownership, not success of the actual load.
      if (restoring && !bound?.mode) {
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
      id = result.sessionId || params.sessionId;
      if (method === "session/new") {
        const session = server.sessions.get(id);
        if (session) {
          const { promptCount, systemPrompt, additionalDirectories } = session;
          firstTurn = { session, initial: { promptCount, systemPrompt, additionalDirectories } };
        }
      }
      if (useBinding && method !== "session/list") {
        bound ??= require("./store.cjs").binding(id, cwd, options.bindingDir);
        if (bound.mode === "plan") {
          const r = remember(
            await peer.request(
              "session/set_config_option",
              { sessionId: id, configId: "mode", value: "plan" },
              5000,
            ),
          );
          result.configOptions = r.configOptions;
          if (result.modes) result.modes.currentModeId = "plan";
        } else if (!bound.mode) bound.save("code");
      }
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
        method === "session/prompt" &&
        params.prompt?.some((b) => b.type !== "text")
      ) {
        const batch = require("./content.cjs").prepare(params.prompt, cwd);
        batch.cleanup();
      }
      const next =
        method === "session/set_mode"
          ? params.modeId
          : method === "session/set_config_option" && params.configId === "mode"
            ? params.value
            : null;
      if (next === "plan") bound?.save("plan");
      if (
        method === "session/set_config_option" &&
        ["effort", "reasoning_effort"].includes(params.configId)
      ) {
        const effort = config.find((o) => o.category === "thought_level");
        if (effort) params = { ...params, configId: effort.id };
      }
      return wake(() =>
        peer.request(method, params, method === "session/prompt" ? 0 : 15000),
      ).then((r) => {
        if (next === "code") bound?.save("code");
        return remember(r);
      });
    },
    async ask(type,text,signal){
      signal.throwIfAborted();
      if(capture || disposed || !options.beta)throw Error("not-ready");
      const state=capture={text:"",bad:false};
      const cancel=()=>this.cancel({sessionId:id});
      signal.addEventListener("abort",cancel,{once:true});
      try{
        const r=await this.request("session/prompt",{sessionId:id,prompt:[{type:"text",text}]});
        signal.throwIfAborted();
        if(state.bad || r.stopReason!=="end_turn")throw Error("decision-rejected");
        return state.text;
      }finally{signal.removeEventListener("abort",cancel);capture=null;}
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
