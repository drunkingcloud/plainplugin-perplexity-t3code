const { JsonRpcError } = require("./vendor/ichen/src/jsonrpc.mjs");
const { version } = require("./package.json");
const { canonical, uuid } = require("./store.cjs");
const t3 = require("./t3-preview.cjs");
const methods = [
  "initialize",
  "session/new",
  "session/list",
  "session/load",
  "session/fork",
  "session/resume",
  "session/set_config_option",
  "session/set_model",
  "session/set_mode",
  "session/prompt",
  "session/close",
  "session/cancel",
];

function router({ client, exec, native, mode, breaker, timeout = 10500, preview = false }) {
  if (!["auto", "exec", "native"].includes(mode))
    throw Error("Expected auto, exec or native");
  const sessions = new Map(),
    opening = new Set();
  let previewClaimed=false, grant, inRead;
  const notify = (method, p) => client.notify(method, p);
  let init = {},
    closed = false;
  async function open(method, p) {
    const resume = method === "session/resume" || method === "session/load";
    if (resume && sessions.has(p.sessionId))
      throw new JsonRpcError(-32600, "Session already open");
    // Persisted v1.5 mappings take precedence over current launch preferences.
    const knownExec = resume && exec.has(p.sessionId);
    const tryNative = resume
      ? !knownExec
      : mode === "native" || (mode === "auto" && !breaker.cooling());
    if (tryNative) {
      const instance = native(client);
      opening.add(instance);
      try {
        const result = await instance.open(
          init,
          method,
          p,
          mode === "native" || resume ? 20000 : timeout,
        );
        const id = result.sessionId || p.sessionId;
        if (!id || closed || sessions.has(id) || (resume && id !== p.sessionId))
          throw Error("Invalid native session");
        sessions.set(id, instance);
        setImmediate(() => {
          if (sessions.get(id) === instance) instance.activate();
        });
        return result;
      } catch (error) {
        await instance.close();
        // Only a transport timeout before user input is eligible. Never retry
        // auth failures, permission denials, resume, or an in-flight prompt.
        if (
          closed ||
          resume ||
          mode !== "auto" ||
          error.code !== -32001 ||
          !/^native request .* timed out/.test(error.message)
        )
          throw error;
        breaker.trip();
      } finally {
        opening.delete(instance);
      }
    }
    if (closed) throw Error("Client closed");
    if (p.additionalDirectories?.length)
      throw new JsonRpcError(-32602, "Exec 不支持附加目录，未发送请求。");
    const result = await exec.rpc(method, p, notify);
    sessions.set(result.sessionId, null);
    return result;
  }
  async function dispatch(method, p = {}) {
    const servers=p.mcpServers;
    const trusted=preview && mode==="native" && Array.isArray(servers) && t3.exact(servers);
    if (
      Array.isArray(p.mcpServers) &&
      p.mcpServers.length &&
      (trusted || (!preview && p.mcpServers.every((s) => s?.name === "t3-code")))
    )
      p = { ...p, mcpServers: [] };
    if (
      p.mcpServers != null &&
      (!Array.isArray(p.mcpServers) || p.mcpServers.length)
    )
      throw new JsonRpcError(
        -32602,
        "当前 CLI 桥接不支持外部 MCP 服务器，未启动任何服务。",
      );
    if (
      [
        "session/new",
        "session/load",
        "session/resume",
        "session/fork",
      ].includes(method) &&
      (p.modeId || p.mode)
    )
      throw new JsonRpcError(-32602, "请在会话建立后单独设置模式。");
    if (method === "initialize") {
      init = p;
      return {
        protocolVersion: 1,
        agentInfo: {
          name: "perplexity-computer",
          title: "Perplexity Computer",
          version,
        },
        agentCapabilities: {
          ...(preview && mode==="native" ? {mcpCapabilities:{acp:true}} : {}),
          loadSession: true,
          sessionCapabilities: {
            list: {},
            ...(mode === "exec" ? { fork: {} } : {}),
            resume: {},
            close: {},
          },
          promptCapabilities: {
            image: true,
            embeddedContext: true,
          },
        },
        authMethods: [],
      };
    }
    if (method === "session/list") {
      if (!p.cwd) return { sessions: [] };
      const cwd = canonical(p.cwd);
      const local = exec.list(p.cwd);
      const ids = new Set(local.map((x) => x.thread));
      const rows = p.cursor ? [] : local.map(({ thread, ...rest }) => rest);
      if (mode === "exec") return { sessions: rows };
      const a = native(client);
      opening.add(a);
      try {
        const r = await a.open(
          init,
          method,
          { cwd: p.cwd, cursor: p.cursor },
          15000,
        );
        for (const x of r.sessions || []) {
          try {
            if (
              uuid(x.sessionId) &&
              !ids.has(x.sessionId) &&
              canonical(x.cwd) === cwd
            )
              rows.push(x);
          } catch {}
        }
        return { sessions: rows, nextCursor: r.nextCursor };
      } finally {
        opening.delete(a);
        await a.close();
      }
    }
    if (method === "session/fork") {
      if (!exec.has(p.sessionId) || sessions.get(p.sessionId))
        throw new JsonRpcError(-32602, "仅支持已保存的 Exec 会话分叉");
      const r = await exec.rpc(method, p, notify);
      sessions.set(r.sessionId, null);
      return r;
    }
    if (
      method === "session/new" ||
      method === "session/resume" ||
      method === "session/load"
    ){
      const eligible=trusted && method==="session/new";
      if(eligible){
        if(previewClaimed)throw new JsonRpcError(-32602,"预览只支持每个 ACP 进程的一个新会话。");
        previewClaimed=true;
      }
      const out=await open(method,p);
      if(eligible)grant=out.sessionId;
      return out;
    }
    if (!sessions.has(p.sessionId))
      throw new JsonRpcError(-32602, "Unknown session; no message sent");
    const instance = sessions.get(p.sessionId);
    if(p.sessionId===grant && ["session/cancel","session/close"].includes(method))inRead?.abort();
    if(method==="session/prompt" && p.prompt?.some(b=>b.type==="text" && /^\s*\/t3-status(?:\s|$)/i.test(b.text))){
      if(p.prompt.length!==1 || p.prompt[0].text.trim()!=="/t3-status")
        throw new JsonRpcError(-32602,"/t3-status 不接受参数或附件。");
      if(!grant || p.sessionId!==grant || !instance || inRead)
        throw new JsonRpcError(-32602,"T3 只读预览不可用或查询进行中。");
      const controller=inRead=new AbortController();
      try{
        const text=await t3.status(client,controller.signal);
        notify("session/update",{sessionId:p.sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}});
        return {stopReason:"end_turn"};
      }catch{throw new JsonRpcError(-32603,"T3 只读查询未确认，未转发给模型，也未重试。");}
      finally{inRead=undefined;}
    }
    if (
      method === "session/set_mode" ||
      (method === "session/set_config_option" && p.configId === "mode")
    ) {
      const value = method === "session/set_mode" ? p.modeId : p.value;
      if (!instance || !["plan", "code"].includes(value))
        throw new JsonRpcError(-32602, "此后端不支持所选模式，未更改权限。");
    }
    if (
      method === "session/prompt" &&
      p.prompt?.length === 1 &&
      /^\/plan(?:\s|$)/i.test(p.prompt[0].text?.trim())
    ) {
      const arg = p.prompt[0].text.trim().slice(5).trim().toLowerCase();
      if (!instance || !["on", "off", "plan", "code", ""].includes(arg))
        throw new JsonRpcError(
          -32602,
          "原生模式请使用 /plan on 或 /plan off。Exec 不支持 Plan。",
        );
      const modeId = ["off", "code"].includes(arg) ? "code" : "plan";
      await instance.request("session/set_mode", {
        sessionId: p.sessionId,
        modeId,
      });
      notify("session/update", {
        sessionId: p.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text:
              modeId === "plan"
                ? "Plan：拒绝变更类权限请求，不是系统沙箱。"
                : "已切换到 Code 模式。",
          },
        },
      });
      return { stopReason: "end_turn" };
    }
    if (
      method === "session/prompt" &&
      p.prompt?.some((b) => b.type !== "text") &&
      p.prompt.some((b) => b.type === "text" && /^\s*\//.test(b.text))
    )
      throw new JsonRpcError(-32602, "请将斜杠命令与附件分开发送。");
    if (
      method === "session/prompt" &&
      p.prompt?.length === 1 &&
      p.prompt[0].text?.trim() === "/backend"
    ) {
      notify("session/update", {
        sessionId: p.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text:
              "perplexity-t3code " +
              version +
              " | " +
              (instance ? "native" : "exec") +
              " | " +
              mode +
              (grant && p.sessionId===grant ? " | MCP: T3 read-only preview (/t3-status)" : " | MCP: off"),
          },
        },
      });
      return { stopReason: "end_turn" };
    }
    try {
      if (!instance) return await exec.rpc(method, p, notify);
      if (method === "session/cancel") {
        instance.cancel(p);
        return {};
      }
      return await instance.request(method, p);
    } finally {
      if (method === "session/close") {
        sessions.delete(p.sessionId);
        await instance?.close();
      }
    }
  }
  async function shutdown() {
    if (closed) return;
    closed = true;
    inRead?.abort();
    exec.shutdown();
    const pending = [...opening, ...sessions.values()].filter(Boolean);
    sessions.clear();
    await Promise.allSettled(pending.map((x) => x.close()));
  }
  return { dispatch, shutdown };
}
module.exports = { router, methods };
