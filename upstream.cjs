const { execFileSync } = require("node:child_process");
const git = (...args) =>
  execFileSync("git", args, {
    cwd: __dirname,
    encoding: "utf8",
    timeout: 20000,
  }).trim();
const pinned = "ef720f9e08f4d29e2d18adf8c832013bb8e1c571";
const url = "https://github.com/IchenDEV/perplexity-computer-acp.git";
const tags = git("ls-remote", "--tags", "--refs", url)
  .split(/\r?\n/)
  .map((x) => x.split(/\s+/));
const newest = tags
  .map((x) => x[1].split("/").pop())
  .filter((x) => /^v\d+\.\d+\.\d+$/.test(x))
  .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
if (
  !tags.some(([hash, name]) => name === "refs/tags/v0.1.0" && hash === pinned)
)
  throw Error("Upstream tag changed; review manually");
console.log({ pinned: "v0.1.0", newest, updateAvailable: newest !== "v0.1.0" });
