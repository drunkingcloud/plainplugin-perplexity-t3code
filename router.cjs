const { JsonRpcError } = require("./vendor/ichen/src/jsonrpc.mjs");
const { version } = require("./package.json");
const { canonical, uuid } = require("./store.cjs");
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

function router({ client, exec, native, mode, breaker, timeout = 10500 }) {
  if (!["auto", "exec", "native"].includes(mode))
    throw Error("Expected auto, exec or native");
  const sessions = new Map(),
    opening = new Set();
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
    )
      return open(method, p);
    if (!sessions.has(p.sessionId))
      throw new JsonRpcError(-32602, "Unknown session; no message sent");
    const instance = sessions.get(p.sessionId);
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
              mode,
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
    exec.shutdown();
    const pending = [...opening, ...sessions.values()].filter(Boolean);
    sessions.clear();
    await Promise.allSettled(pending.map((x) => x.close()));
  }
  return { dispatch, shutdown };
}
module.exports = { router, methods };
