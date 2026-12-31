// Explicit opt-in only: real Computer usage. No project data sent by this test.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const cwd = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pplx-acp-"));
function start() {
  const child = spawn(process.execPath, ["bridge.cjs"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  let id = 0,
    answer = "",
    pending = new Map();
  createInterface({ input: child.stdout }).on("line", (l) => {
    const x = JSON.parse(l),
      u = x.params?.update;
    if (u) {
      console.log(u.sessionUpdate, u.kind || "", u.status || "");
      if (u.sessionUpdate === "agent_message_chunk") answer += u.content.text;
    } else {
      const r = pending.get(x.id);
      pending.delete(x.id);
      if (x.error) r.reject(Error(x.error.message));
      else r.resolve(x.result);
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  return {
    call,
    answer: () => answer,
    close: async () => {
      child.stdin.end();
      await once(child, "exit");
    },
  };
}
(async () => {
  let client = start();
  try {
    await client.call("initialize", { protocolVersion: 1 });
    const { sessionId } = await client.call("session/new", {
      cwd,
      mcpServers: [],
    });
    await client.call("session/set_config_option", {
      sessionId,
      configId: "model",
      value: "pplx_asi_gemini_neon",
    });
    await client.call("session/set_config_option", {
      sessionId,
      configId: "reasoning_effort",
      value: "low",
    });
    const prompt = (text) =>
      client.call("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text }],
      });
    await prompt(
      "Remember CEDAR-618 for my next message. Create only demo.txt in this empty directory with content V15. Reply with only READY.",
    );
    assert.equal(
      fs.readFileSync(path.join(cwd, "demo.txt"), "utf8").trim(),
      "V15",
    );
    assert.match(client.answer(), /READY/);
    await client.close();
    client = start();
    await client.call("initialize", { protocolVersion: 1 });
    await client.call("session/resume", { sessionId, cwd, mcpServers: [] });
    await prompt(
      "What word and number did I ask you to remember? Reply only with that code. No tools.",
    );
    console.log("resume:", client.answer());
    assert.match(client.answer(), /CEDAR-618/);
  } finally {
    await client.close();
    fs.rmSync(path.join(cwd, "demo.txt"), { force: true });
    try {
      fs.rmdirSync(cwd);
    } catch {}
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
