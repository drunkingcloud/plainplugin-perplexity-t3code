const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { native } = require("../native.cjs");
const { binding } = require("../store.cjs");

const block = (text) => ({ type: "text", text });
function fixture(t, { fail = false, listed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "acp-test-"));
  const cwd = process.cwd(), sessionId = randomUUID(), calls = [];
  const adapter = native({ notify() {} }, {
    bindingDir: dir,
    cliHelper: {
      getModels: async () => [], getSkills: async () => [],
      getSessionUsage: async () => ({ ok: false }),
    },
    upstreamFactory: () => ({
      ensureStarted: async () => ({ protocolVersion: 1 }),
      dispose: async () => {},
      async request(method, params) {
        calls.push({ method, params });
        if (method === "session/list")
          return { sessions: listed ? [{ sessionId, cwd }] : [] };
        if (method === "session/prompt") return { stopReason: "end_turn" };
        if (fail) throw Error("mock cannot restore");
        return { sessionId };
      },
    }),
  });
  t.after(async () => {
    await adapter.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    calls, dir, sessionId,
    bind: () => binding(sessionId, cwd, dir).save("code"),
    open: (method = "session/load", extra = {}) => adapter.open(
      { protocolVersion: 1, clientCapabilities: {} }, method,
      { cwd, mcpServers: [], ...(method === "session/new" ? {} : { sessionId }), ...extra }, 3000,
    ),
    send: (...parts) => adapter.request("session/prompt", { sessionId, prompt: parts.map(block) }),
  };
}

for (const method of ["session/load", "session/resume"]) {
  test(method + ": verified binding does not require list membership", async (t) => {
    const f = fixture(t);
    f.bind();
    await f.open(method);
    await f.send("delegate once");
    assert.deepEqual(f.calls.map(x => x.method), [method, "session/prompt"]);
  });
}
test("bound load failure propagates without creating or replaying", async (t) => {
  const f = fixture(t, { fail: true });
  f.bind();
  await assert.rejects(f.open(), /mock cannot restore/);
  assert.deepEqual(f.calls.map(x => x.method), ["session/load"]);
});
test("cross-workspace binding fails even if listed", async (t) => {
  const f = fixture(t, { listed: true });
  binding(f.sessionId, f.dir, f.dir).save("code");
  await assert.rejects(f.open(), /workspace or mode mismatch/);
  assert.equal(f.calls.length, 0);
});
test("damaged mode cannot be rescued by a list match", async (t) => {
  const f = fixture(t, { listed: true });
  f.bind();
  const file = path.join(f.dir, f.sessionId + ".json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...saved, mode: "invalid" }));
  await assert.rejects(f.open(), /workspace or mode mismatch/);
  assert.equal(f.calls.length, 0);
});
test("restored Plan keeps its read-only instruction and counts it before sending", async (t) => {
  const f = fixture(t);
  binding(f.sessionId, process.cwd(), f.dir).save("plan");
  await f.open();
  await assert.rejects(f.send("a".repeat(40000)), /40000/);
  await f.send("inspect");
  const prompts = f.calls.filter(x => x.method === "session/prompt");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].params.prompt[0].text, /Plan Mode.*read-only/);
});
test("unknown ID still requires project membership", async (t) => {
  const f = fixture(t);
  await assert.rejects(f.open(), /会话不在/);
  assert.deepEqual(f.calls.map(x => x.method), ["session/list"]);
  const g = fixture(t, { listed: true });
  await g.open();
  assert.deepEqual(g.calls.map(x => x.method), ["session/list", "session/load"]);
});
test("final text budget includes prefixes; rejection preserves first-turn state", async (t) => {
  const f = fixture(t);
  await f.open("session/new", { systemPrompt: "private-prefix" });
  await assert.rejects(f.send("中".repeat(39999)), (e) =>
    /40015/.test(e.message) && !/private-prefix|中中/.test(e.message));
  await f.send("ok");
  const prompts = f.calls.filter(x => x.method === "session/prompt");
  assert.equal(prompts.length, 1);
  assert.deepEqual(prompts[0].params.prompt, [block("private-prefix"), block("ok")]);
});
test("combined blocks, code points, and exact budget; no truncation", async (t) => {
  const f = fixture(t);
  await f.open("session/new");
  await f.send("a".repeat(39999));
  await f.send("𠀀".repeat(40000));
  await assert.rejects(f.send("中".repeat(40001)), /40001/);
  await assert.rejects(f.send("a".repeat(20000), "b".repeat(19999)), /40001/);
  await assert.rejects(f.send("x".repeat(49954), "y".repeat(1697)), /51653/);
  assert.deepEqual(f.calls.filter(x => x.method === "session/prompt")
    .map(x => x.params.prompt[0].text.length), [39999, 80000]);
});
