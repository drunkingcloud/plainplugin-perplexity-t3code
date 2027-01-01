// Opt-in only. Use a dedicated, synthetic T3 /backend thread. One real prompt.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { validate } = require("./t3-read-probe.cjs");

async function run(binding) {
  validate(binding);
  if (process.platform !== "win32") throw Error("Windows only");
  const { native } = require("../native.cjs");
  let answer = "", calls = 0, timer, client;
  function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-read-"));
    if (/[%"!^&|<>$`\r\n]/.test(dir)) throw Error("Unsupported path");
    fs.copyFileSync(path.join(__dirname, "t3-read-probe.cjs"), path.join(dir, "read.cjs"));
    fs.writeFileSync(path.join(dir, "fixture.json"), JSON.stringify(binding), { flag: "wx" });
    return dir;
  }
  function cleanup(dir) {
    for (const file of ["started", "verified", "fixture.json", "read.cjs"])
      fs.rmSync(path.join(dir, file), { force: true });
    try { fs.rmdirSync(dir); } catch { console.warn("Nonempty test directory retained"); }
  }
  const check = fixture();
  let proof;
  try {
    const result = execFileSync(process.execPath, ["read.cjs"], {
      cwd: check, encoding: "utf8", timeout: 30000,
    });
    proof = JSON.parse(result).proof;
    if (!/^[a-f0-9]{20}$/.test(proof)) throw Error("Missing synthetic proof");
  } finally { cleanup(check); }
  const dir = fixture();
  try {
    client = native({
      notify(method, { update }) {
        if (update?.sessionUpdate === "agent_message_chunk") answer += update.content.text;
        if (update?.sessionUpdate === "tool_call") calls++;
      },
      async request() { return { outcome: { outcome: "cancelled" } }; },
    });
    const { sessionId } = await client.open({ protocolVersion: 1, clientCapabilities: {} },
      "session/new", { cwd: dir, mcpServers: [] }, 20000);
    client.activate();
    const command = 'node "' + path.join(dir, "read.cjs") + '"';
    const text = "Isolated read-only T3 acceptance. Use your local device shell to run " +
      "exactly this one command once: " + command + " . It queries metadata of a " +
      "synthetic task only. Return just its proof field. No other commands, files, " +
      "delegation or retries. If unavailable reply UNAVAILABLE.";
    const result = await Promise.race([
      client.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Timeout")), 120000); }),
    ]);
    const verified = fs.existsSync(path.join(dir, "verified")) &&
      answer.trim() === proof && calls === 1 && result.stopReason === "end_turn";
    console.log({ verified, calls });
    if (!verified) process.exitCode = 2;
  } finally {
    clearTimeout(timer);
    try { await client?.close(); } finally { cleanup(dir); }
  }
}
if (require.main === module) {
  const [, , mode, projectId, threadId] = process.argv;
  if (mode !== "--live") console.log("Requires --live PROJECT_ID SYNTHETIC_THREAD_ID");
  else run({ projectId, threadId }).catch(() => {
    console.error("Probe incomplete; do not automatically retry.");
    process.exitCode = 1;
  });
}
