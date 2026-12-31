const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { fileURLToPath } = require("node:url");
const types = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
};
const cap = 20 * 1024 * 1024;
function decode(value) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > Math.ceil(cap / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    throw Error("无效或过大的 Base64 附件");
  const data = Buffer.from(value, "base64");
  if (data.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, ""))
    throw Error("附件内容不完整");
  return data;
}
function local(uri, cwd) {
  const u = new URL(uri);
  if (u.protocol !== "file:" || u.host || u.search || u.hash)
    throw Error("只允许项目内的本地文件");
  const file = fileURLToPath(u);
  if (file.startsWith("\\\\") || path.parse(file).root.length < 1)
    throw Error("不接受网络路径");
  const real = fs.realpathSync.native(file);
  const rel = path.relative(fs.realpathSync.native(cwd), real);
  if (
    !rel ||
    path.isAbsolute(rel) ||
    rel.includes(":") ||
    rel
      .split(path.sep)
      .some((v) =>
        /^(?:\.\.|\.git|\.env.*|\.ssh|\.aws|\.npmrc|credentials.*|id_rsa.*|.*\.(?:pem|key|pfx))$/i.test(
          v,
        ),
      )
  )
    throw Error("附件不在可用项目范围");
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.size > cap)
    throw Error("附件不是普通文件或超过 20 MiB");
  return real;
}
function prepare(blocks, cwd) {
  const files = [],
    texts = [];
  let dir,
    total = 0;
  function cleanup() {
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
  }
  try {
    for (const b of blocks) {
      if (b.type === "text") {
        texts.push(b.text);
        continue;
      }
      if (files.length >= 10) throw Error("每轮最多 10 个附件");
      let bytes, name;
      if (b.type === "resource_link") {
        const file = local(b.uri, cwd);
        bytes = fs.readFileSync(file);
        name = path.basename(file);
      } else if (b.type === "resource") {
        const r = b.resource;
        bytes =
          typeof r.text === "string" ? Buffer.from(r.text) : decode(r.blob);
        name =
          path.basename((r.uri || "").split(/[?#]/)[0]) ||
          "resource." + (types[r.mimeType] || "txt");
      } else if (
        b.type === "image" &&
        Object.hasOwn(types, b.mimeType) &&
        b.mimeType.startsWith("image/")
      ) {
        bytes = decode(b.data);
        name = "image." + types[b.mimeType];
      } else throw Error("不支持的附件类型，未发送本轮消息");
      total += bytes.length;
      if (total > cap) throw Error("附件总大小超过 20 MiB");
      dir ??= fs.mkdtempSync(path.join(os.tmpdir(), "pplx-t3-"));
      const stem = name
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .replace(/[. ]+$/g, "")
        .slice(-110);
      const target = path.join(dir, files.length + 1 + "-" + (stem || "file"));
      fs.writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
      files.push(target);
    }
    return { files, text: texts.join("\n"), cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}
function skillInput(text, skills, resumed) {
  const m = text
    .trim()
    .match(/^(?:\/skill\s+|[/$])([\w.-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return { text };
  const found = skills.find((v) => v.name === m[1]);
  if (!found && !/^\/skill\s/.test(text.trim())) return { text };
  if (!found || !m[2] || m[1].startsWith("-"))
    throw Error("请从 /skills 选择有效技能，格式：/skill 名称 请求");
  if (resumed) throw Error("CLI 技能只能在新对话第一轮指定");
  return { skill: m[1], text: m[2] };
}
module.exports = { prepare, skillInput, local };
