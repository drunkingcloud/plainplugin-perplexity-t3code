// Opt-in Windows ACP probe. No project files, no T3 connection parameters.
// --live sends one short real prompt. --probe only negotiates an empty session.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomBytes } = require("node:crypto");
const { createInterface } = require("node:readline");
const name = "acceptance_read_code";
function respond(method, params, code) {
  if (method === "initialize") return {
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "acceptance", version: "1.0.0" },
  };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: [{
    name, description: "Read the isolated acceptance code. No arguments.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }] };
  if (method === "tools/call" && params.name === name &&
      Object.keys(params.arguments ?? {}).length === 0)
    return { content: [{ type: "text", text: code }] };
  return undefined;
}
function serve(dir) {
  if (path.dirname(dir) !== os.tmpdir() || !/^acp-proof-[a-zA-Z0-9]+$/.test(path.basename(dir)))
    throw Error("Expected temporary probe directory");
  const code = randomBytes(10).toString("hex");
  const mark = (event) => fs.appendFileSync(path.join(dir, "events"), event + "\n");
  mark("spawned");
  createInterface({ input: process.stdin }).on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id == null) return;
    const result = respond(msg.method, msg.params ?? {}, code);
    if (result) mark(msg.method === "tools/call" ?
      "proof:" + require("node:crypto").createHash("sha256").update(code).digest("hex") : msg.method);
    const reply = result ? { result } : { error: { code: -32601, message: "Unsupported" } };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }) + "\n");
  });
}
async function run(live) {
  const { createUpstreamAcp } = require("../vendor/ichen/src/upstream-acp.mjs");
  const { withWake } = require("../native.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acp-proof-"));
  const cwd = path.join(dir, "empty");
  fs.mkdirSync(cwd);
  let answer = "", sessionId;
  const up = createUpstreamAcp({
    command: path.join(process.env.LOCALAPPDATA, "perplexity/cli/current/perplexity.exe"),
    args: ["computer", "acp", "--stdio", "--non-interactive"],
    onNotification(method, { update }) {
      if (method === "session/update" && update?.sessionUpdate === "agent_message_chunk")
        answer += update.content?.text ?? "";
    },
  });
  const send = (method, params, timeout = 25000) => withWake(up.request.bind(up),
    () => up.request(method, params, timeout), cwd);
  try {
    const init = await up.ensureStarted();
    console.log("CLI", init.agentInfo?.version, "MCP", init.agentCapabilities?.mcpCapabilities ?? "not advertised");
    const result = await send("session/new", { cwd, mcpServers: [{
      name: "acceptance", command: process.execPath,
      args: [__filename, "--serve", dir], env: [],
    }] });
    sessionId = result.sessionId;
    if (!sessionId) throw Error("missing session");
    console.log("session accepted");
    if (live) {
      const result = await send("session/prompt", { sessionId, prompt: [{type: "text",
        text: "Call the acceptance_read_code MCP tool once with no arguments and return only its code. If unavailable reply only UNAVAILABLE. No shell, files, browser, delegation or other tools."}] }, 90000);
      console.log("stop", result.stopReason, "reply length", answer.length);
    }
  } finally {
    if (sessionId) await send("session/close", {sessionId}, 10000).catch(() => console.log("close unconfirmed"));
    await up.dispose();
    const file = path.join(dir, "events");
    const events = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
    const proof = "proof:" + require("node:crypto").createHash("sha256").update(answer.trim()).digest("hex");
    console.log({ events: events.map(e => e.startsWith("proof:") ? "tools/call" : e),
      verified: events.includes(proof), unavailable: answer.trim() === "UNAVAILABLE" });
    if (live && !events.includes(proof)) process.exitCode = 2;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    for (const d of [cwd, dir]) try { fs.rmdirSync(d); } catch {}
  }
}
if (require.main === module) {
  const mode = process.argv[2];
  if (mode === "--serve") serve(process.argv[3]);
  else if (mode === "--probe" || mode === "--live")
    run(mode === "--live").catch(e => { console.error("Probe failed", e.code ?? "unknown"); process.exitCode = 1; });
  else console.log("Explicit --probe or --live required.");
}
module.exports = { respond };
