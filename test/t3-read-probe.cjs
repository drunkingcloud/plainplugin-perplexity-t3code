// Research fixture only. Copy to a fresh temporary directory with a host-created
// binding for a synthetic T3 thread. Never install or use as an authorization layer.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function validate(b) {
  if (!b || typeof b.threadId !== "string" || !b.threadId.startsWith("mcp:") ||
      !uuid.test(b.threadId.slice(4)) || typeof b.projectId !== "string" ||
      !uuid.test(b.projectId)) throw Error("Invalid test binding");
}
function project(b, response) {
  validate(b);
  const t = response?.thread;
  if (t?.threadId !== b.threadId || t.projectId !== b.projectId ||
      t.providerInstanceId !== "perplexityComputer" || t.parentThreadId !== null ||
      t.status !== "completed" || t.runCount !== 1 || response.error !== null ||
      !Array.isArray(response.messages) || response.messages.length ||
      typeof t.title !== "string" || !/^ACP-PROOF-[a-f0-9]{20}$/.test(t.title))
    throw Error("Not the expected isolated thread");
  return { status: t.status, proof: t.title.slice(10) };
}
function read() {
  if (process.argv.length !== 2 || path.dirname(__dirname) !== os.tmpdir() ||
      !/^acp-read-[a-zA-Z0-9]+$/.test(path.basename(__dirname))) throw Error("Not a fixture");
  const b = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture.json"), "utf8"));
  validate(b);
  const cli = path.join(os.homedir(), ".t3", "bin", "t3.cmd");
  if (/[%"!^&|<>\r\n]/.test(cli)) throw Error("Unsupported launcher path");
  // A second attempt must fail even after timeout. No arbitrary flags or target input.
  fs.writeFileSync(path.join(__dirname, "started"), "1", { flag: "wx" });
  const raw = execFileSync(path.join(process.env.SystemRoot, "System32", "cmd.exe"),
    ["/d", "/s", "/c", `""${cli}" thread show ${b.threadId} --messages 0 --json"`],
    { timeout: 25000, windowsHide: true, windowsVerbatimArguments: true,
      encoding: "utf8", maxBuffer: 65536, stdio: ["ignore", "pipe", "ignore"] });
  const result = project(b, JSON.parse(raw));
  fs.writeFileSync(path.join(__dirname, "verified"), "1", { flag: "wx" });
  return result;
}
if (require.main === module) {
  try { console.log(JSON.stringify(read())); }
  catch { console.error("Read-only test unavailable"); process.exitCode = 1; }
}
module.exports = { validate, project };
