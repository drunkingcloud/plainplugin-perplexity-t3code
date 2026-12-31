const { run } = require("./turn.cjs");
const { prepare, skillInput } = require("./content.cjs");
const { store, root } = require("./store.cjs");
const db = store();
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const {
  resolvePerplexityBin,
  createCliHelper,
} = require("./vendor/ichen/src/cli-helper.mjs");
const {
  BUILTIN_SLASH_COMMANDS,
  parseLocalSlashCommand,
} = require("./vendor/ichen/src/session-enhancer.mjs");
const { JsonRpcError } = require("./vendor/ichen/src/jsonrpc.mjs");
const cli = resolvePerplexityBin(),
  helper = createCliHelper();
const sessions = new Map();
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const cache = join(root, "models-v2.json");
const label = (v) =>
  v === "xhigh" ? "Extra High" : v[0].toUpperCase() + v.slice(1);
let catalog;
async function load() {
  let data;
  try {
    data = await new Promise((resolve, reject) =>
      execFile(
        cli,
        ["computer", "models", "--efforts", "--json"],
        { windowsHide: true, timeout: 12000 },
        (err, out) => {
          try {
            if (err) throw err;
            const d = JSON.parse(out);
            if (!d.models?.length) throw Error("Empty catalog");
            resolve(d);
          } catch (e) {
            reject(e);
          }
        },
      ),
    );
    try {
      fs.writeFileSync(cache, JSON.stringify(data));
    } catch {}
  } catch (e) {
    if (!fs.existsSync(cache)) throw e;
    data = JSON.parse(fs.readFileSync(cache, "utf8"));
  }
  const list = new Map();
  for (const m of data.models) {
    list.set(m.model, m);
    for (const v of m.speeds || [])
      if (v.model !== m.model)
        list.set(v.model, {
          ...m,
          model: v.model,
          label: m.label + " · " + v.label,
        });
  }
  for (const m of data.modes || [])
    list.set(m.mode, { ...m, label: "Computer · " + m.label, efforts: [] });
  list.set("computer", { label: "Computer · Auto", efforts: [] });
  return list;
}
function options(s) {
  const m = s.list.get(s.model);
  const opts = [
    {
      id: "model",
      category: "model",
      type: "select",
      name: "Model",
      currentValue: s.model,
      options: [...s.list].map(([value, x]) => ({
        value,
        name: x.label,
        description: x.description,
      })),
    },
  ];
  if (m.efforts?.length)
    opts.push({
      id: "reasoning_effort",
      category: "thought_level",
      type: "select",
      name: "Reasoning effort",
      currentValue: s.effort,
      options: m.efforts.map((value) => ({ value, name: label(value) })),
    });
  return opts;
}
function select(s, id) {
  if (id === "default") id = "computer";
  if (!s.list.has(id)) throw Error("Unknown Computer model");
  if (s.model !== id) {
    s.model = id;
    const m = s.list.get(id);
    s.effort = m.default_effort || m.efforts?.[0];
  }
}
const descriptions = {
  status: "查看后端、设备状态、模型与会话地址",
  open: "查看 Computer 网页会话链接",
  usage: "查询当前远端会话的用量",
  diff: "查看当前远端会话的差异记录",
};
const commands = BUILTIN_SLASH_COMMANDS.filter((x) =>
  Object.hasOwn(descriptions, x.name),
).map((x) => ({ ...x, description: descriptions[x.name] }));
commands.push({
  name: "backend",
  description: "查看统一版版本号、实际后端和路由模式",
});
commands.push(
  { name: "skills", description: "列出已登录账号中的 Computer 技能" },
  {
    name: "skill",
    description: "在新会话指定技能",
    input: { hint: "名称 请求" },
  },
);
async function rpc(method, p, notify) {
  const ok = (result) => result;
  const fail = (code, message) => {
    throw new JsonRpcError(code, message);
  };
  if (
    ["session/new", "session/resume", "session/load", "session/fork"].includes(
      method,
    )
  ) {
    const restoring = method === "session/resume" || method === "session/load";
    const fork = method === "session/fork";
    const sessionId = restoring ? p.sessionId : randomUUID();
    if (sessions.get(sessionId)?.cancel) return fail(-32600, "Session busy");
    if (fork && sessions.get(p.sessionId)?.cancel)
      return fail(-32600, "Session busy");
    const saved = restoring || fork ? db.restore(p.sessionId, p.cwd) : null;
    if (method === "session/load") {
      const { stdout } = await require("node:util")
        .promisify(execFile)(
          cli,
          [
            "computer",
            "session",
            "export",
            saved.thread,
            "--format",
            "jsonl",
            "--non-interactive",
          ],
          { windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024 },
        )
        .catch(() => {
          throw Error("无法读取历史，请改用 resume");
        });
      for (const update of require("./store.cjs").transcript(
        stdout,
        saved.thread,
      ))
        notify("session/update", { sessionId, update });
    }
    const list = await (catalog ??= load().catch((e) => {
      catalog = null;
      throw e;
    }));
    const state = {
      cwd: p.cwd,
      list,
      context: restoring ? "" : p.systemPrompt,
    };
    const preferred =
      [...list.values()].find((m) => m.mode && m.default)?.description || "";
    select(
      state,
      [...list].find(
        ([, m]) => m.efforts?.length && preferred.startsWith(m.label + " ·"),
      )?.[0] || list.keys().next().value,
    );
    if (saved) {
      select(state, saved.model);
      state.effort = saved.effort;
      if (fork) state.fork = saved.thread;
      else state.thread = saved.thread;
    }
    sessions.set(sessionId, state);
    state.skills = helper.getSkills().catch(() => []);
    state.skills.then((skills) => {
      if (!sessions.has(sessionId) || !skills.length) return;
      const extras = skills
        .filter((x) => !commands.some((c) => c.name === x.name))
        .map((x) => ({
          ...x,
          input: { hint: "what to do" },
          _meta: { "cognition.ai/category": "Skills" },
        }));
      notify("session/update", {
        sessionId,
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: [...commands, ...extras],
        },
      });
    });
    setImmediate(() => {
      if (sessions.has(sessionId))
        notify("session/update", {
          sessionId,
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: commands,
          },
        });
    });
    const availableModels = [...list].map(([modelId, m]) => ({
      modelId,
      name: m.label,
      description: m.description,
      _meta: {
        supportsReasoningEffort: !!m.efforts?.length,
        reasoningEffort: m.default_effort,
        reasoningEfforts: (m.efforts || []).map((value) => ({
          value,
          label: label(value),
        })),
      },
    }));
    return ok({
      sessionId,
      configOptions: options(state),
      models: { currentModelId: state.model, availableModels },
    });
  }
  const s = sessions.get(p.sessionId);
  if (!s) return fail(-32601, "Unsupported method");
  if (
    method === "session/set_model" ||
    method === "session/set_config_option"
  ) {
    const id =
        p.configId === "effort" ? "reasoning_effort" : (p.configId ?? "model"),
      raw = p.modelId ?? p.value;
    const v = id === "model" && raw === "default" ? "computer" : raw;
    if (s.cancel) return fail(-32600, "Session busy");
    if (s.thread && v !== (id === "model" ? s.model : s.effort))
      return fail(-32602, "请新建对话后再更换模型或推理强度。");
    if (id === "model") select(s, v);
    else if (
      id === "reasoning_effort" &&
      s.list.get(s.model).efforts?.includes(v)
    )
      s.effort = v;
    else return fail(-32602, "Unsupported Computer option: " + id + "=" + v);
    return ok(
      method === "session/set_model" ? {} : { configOptions: options(s) },
    );
  }
  if (method === "session/cancel" || method === "session/close") {
    s.cancel?.();
    if (method === "session/close") sessions.delete(p.sessionId);
    return ok({});
  }
  if (method !== "session/prompt") return fail(-32601, "Unsupported method");
  if (s.cancel) return fail(-32600, "Turn already running");
  if (!p.prompt?.length) return fail(-32602, "Empty prompt");
  const emit = (update) =>
    notify("session/update", { sessionId: p.sessionId, update });
  const cmd =
    p.prompt.every((b) => b.type === "text") &&
    (parseLocalSlashCommand(p.prompt) ??
      (p.prompt.length === 1 && p.prompt[0].text?.trim() === "/skills"
        ? { name: "skills" }
        : null));
  if (cmd) {
    if (!commands.some((x) => x.name === cmd.name))
      return fail(-32602, "Exec 不支持此命令；没有将其转发给模型。");
    const url = s.thread
      ? "https://www.perplexity.ai/computer/tasks/" + s.thread
      : "尚未开始远端对话";
    let text = url;
    if (cmd.name === "skills") {
      text =
        (await s.skills).map((x) => x.name + ": " + x.description).join("\n") ||
        "暂无可用技能";
    } else if (cmd.name === "status") {
      const device = await helper.getDeviceStatus();
      text = [
        "Backend: exec",
        "Device: " + (device.data?.state || "unknown"),
        "Model: " + s.model,
        "Effort: " + (s.effort || "default"),
        url,
      ].join("\n");
    } else if (cmd.name === "usage" || cmd.name === "diff") {
      if (s.thread) {
        const res = await (cmd.name === "usage"
          ? helper.getSessionUsage(s.thread)
          : helper.getSessionDiff(s.thread));
        text = res.ok
          ? (cmd.name === "usage"
              ? JSON.stringify(res.data, null, 2)
              : res.stdout) || "无记录"
          : "无法读取会话信息";
      }
    }
    emit({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
    return { stopReason: "end_turn" };
  }
  const batch = prepare(p.prompt, s.cwd);
  let cancelled = false;
  s.cancel = () => {
    cancelled = true;
  };
  try {
    const { text, skill } = skillInput(
      batch.text,
      /^\s*[/$]/.test(batch.text) ? await s.skills : [],
      !!s.thread,
    );
    if (cancelled) return { stopReason: "cancelled" };
    const prompt = text.trim()
      ? text
      : batch.files.length
        ? "请查看所附文件。"
        : "";
    if (!prompt) return fail(-32602, "Empty prompt");
    const input = !s.thread && s.context ? s.context + "\n\n" + prompt : prompt;
    return await run({
      cli,
      s,
      id: p.sessionId,
      prompt: input,
      files: batch.files,
      skill,
      emit,
      save: db.save,
    });
  } finally {
    s.cancel = null;
    batch.cleanup();
  }
}
module.exports = {
  list: (cwd) => db.list(cwd),
  rpc,
  has: (id) => sessions.has(id) || db.has(id),
  shutdown() {
    for (const s of sessions.values()) s.cancel?.();
  },
};
