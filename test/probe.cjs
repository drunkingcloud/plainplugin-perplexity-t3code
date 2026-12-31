// Explicit integration checks. Only --turn and --cancel submit synthetic prompts.
const { spawn } = require("node:child_process");
const { JsonRpcPeer } = require("../vendor/ichen/src/jsonrpc.mjs");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const flags = new Set(process.argv.slice(2));
const t = Date.now();
const child = spawn(
  process.execPath,
  ["bridge.cjs", "--backend=" + (flags.has("--exec") ? "exec" : "native")],
  { stdio: ["pipe", "pipe", "inherit"] },
);
const peer = new JsonRpcPeer(child.stdout, child.stdin);
let answer = "",
  events = new Set();
peer.onRequest("session/request_permission", async () => ({
  outcome: { outcome: "cancelled" },
}));
peer.onAnyNotification((_, { update: u }) => {
  if (!u) return;
  events.add(u.sessionUpdate);
  if (u.sessionUpdate === "agent_message_chunk") answer += u.content.text;
});
const call = (m, p, ms = 95000) => peer.request(m, p, ms);
async function main() {
  await call("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "local-verification", version: "1" },
  });
  const s = await call("session/new", { cwd: process.cwd(), mcpServers: [] });
  const id = s.sessionId;
  console.log(
    "setup ms",
    Date.now() - t,
    s.configOptions.map((o) => [o.id, o.currentValue, o.options?.length]),
  );
  if (!flags.has("--cancel") && !flags.has("--turn")) return;
  const model = s.configOptions.find((o) => o.category === "model");
  const neon = model?.options.find((o) => o.value === "pplx_asi_gemini_neon");
  if (neon)
    await call("session/set_config_option", {
      sessionId: id,
      configId: model.id,
      value: neon.value,
    });
  const cancel = flags.has("--cancel");
  const text = cancel
    ? "Write 60 distinct sentences about the ocean, 15 words each. Do not use tools or files."
    : "Reply only PROBE-OK. Do not use tools or files.";
  const pending = call("session/prompt", {
    sessionId: id,
    prompt: [{ type: "text", text }],
  });
  const timer =
    cancel &&
    setTimeout(() => peer.notify("session/cancel", { sessionId: id }), 5500);
  const result = await pending;
  clearTimeout(timer);
  console.log("stopReason", result.stopReason, "elapsed", Date.now() - t, [
    ...events,
  ]);
  if (cancel) assert.equal(result.stopReason, "cancelled");
  else assert.match(answer, /PROBE-OK/);
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    const timer = setTimeout(() => child.kill(), 3500);
    peer.close();
    child.stdin.end();
    if (child.exitCode === null) await once(child, "exit");
    clearTimeout(timer);
  });
