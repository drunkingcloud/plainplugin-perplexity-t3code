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
module.exports = { store, uuid, root };
