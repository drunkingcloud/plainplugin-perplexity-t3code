const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const root = path.join(process.env.LOCALAPPDATA, "perplexity-t3code");
const uuid = (v) =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
function canonical(dir) {
  if (!path.isAbsolute(dir)) throw Error("Absolute workspace path required");
  return fs.realpathSync.native(dir).toLowerCase();
}
function store(dir = path.join(root, "sessions")) {
  fs.mkdirSync(dir, { recursive: true });
  function file(id) {
    if (!uuid(id)) throw Error("Invalid ACP session ID");
    return path.join(dir, id + ".json");
  }
  return {
    list(cwd) {
      canonical(cwd);
      const rows = [];
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const sessionId = name.slice(0, -5);
        try {
          const { model, thread } = this.restore(sessionId, cwd);
          rows.push({
            sessionId,
            cwd,
            thread,
            title: "Exec · " + model + " · " + sessionId.slice(0, 8),
            updatedAt: fs.statSync(file(sessionId)).mtime.toISOString(),
          });
        } catch {}
      }
      return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    has(id) {
      return uuid(id) && fs.existsSync(file(id));
    },
    save(id, { cwd, model, effort, thread }) {
      if (!uuid(thread)) throw Error("Invalid Computer session ID");
      const target = file(id),
        tmp = target + "." + randomUUID() + ".tmp";
      fs.writeFileSync(
        tmp,
        JSON.stringify({ cwd: canonical(cwd), model, effort, thread }),
        { flag: "wx", mode: 0o600 },
      );
      fs.renameSync(tmp, target);
    },
    restore(id, cwd) {
      const data = JSON.parse(fs.readFileSync(file(id), "utf8"));
      if (!uuid(data.thread) || data.cwd !== canonical(cwd))
        throw Error("Session workspace mismatch");
      return data;
    },
  };
}
function binding(id, cwd, dir = path.join(root, "native")) {
  if (!uuid(id)) throw Error("Invalid native ID");
  const workspace = canonical(cwd),
    file = path.join(dir, id + ".json");
  const saved = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : null;
  if (
    saved &&
    (saved.cwd !== workspace || !["code", "plan"].includes(saved.mode))
  )
    throw Error("Native workspace or mode mismatch");
  return {
    mode: saved?.mode,
    save(mode) {
      if (!["code", "plan"].includes(mode)) throw Error("Unknown mode");
      fs.mkdirSync(dir, { recursive: true });
      const tmp = file + "." + randomUUID() + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ cwd: workspace, mode }), {
        flag: "wx",
        mode: 0o600,
      });
      fs.renameSync(tmp, file);
      this.mode = mode;
    },
  };
}
function transcript(raw, id) {
  const out = [];
  for (const s of raw.split(/\r?\n/)) {
    if (!s.trim()) continue;
    const x = JSON.parse(s);
    if (x.task_id !== id) throw Error("Unexpected session history");
    if (x.type !== "item") continue;
    const user = x.kind === "user_message";
    if (!user && x.kind !== "answer_markdown") continue;
    const text = user ? x.text : x.markdown;
    if (typeof text === "string" && text)
      out.push({
        sessionUpdate: user ? "user_message_chunk" : "agent_message_chunk",
        content: { type: "text", text },
      });
  }
  return out;
}
module.exports = { store, uuid, root, canonical, transcript, binding };
