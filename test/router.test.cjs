const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { router } = require("../router.cjs");
const { deploy } = require("../install.cjs");
test("T3 optional local server is never forwarded to Computer", async () => {
  const api = setup({ mode: "exec" });
  await api.dispatch("session/new", {
    mcpServers: [{ name: "t3-code", command: "not-run" }],
  });
  assert.deepEqual(api.calls, ["exec:session/new"]);
});
test("fresh T3 install, upgrade, rollback and uninstall isolate settings", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "t3-clean-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "userdata", "settings.json");
  fs.mkdirSync(path.dirname(file));
  const old = {
    theme: "test",
    providerInstances: { other: { enabled: true } },
  };
  fs.writeFileSync(file, JSON.stringify(old));
  const read = () => JSON.parse(fs.readFileSync(file));
  const first = deploy(home);
  assert.equal(
    read().providerInstances.perplexityComputer.config.commandPath,
    process.execPath,
  );
  assert.notEqual(deploy(home), first);
  assert.equal(deploy(home, true), first);
  assert.equal(deploy(home, true), null);
  assert.deepEqual(read(), old);
  deploy(home);
  deploy(home, "uninstall");
  assert.deepEqual(read(), old);
});
test("refuse unrelated provider with matching ID", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "t3-conflict-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "userdata"));
  const f = path.join(home, "userdata", "settings.json");
  const raw = JSON.stringify({
    providerInstances: { perplexityComputer: { driver: "other" } },
  });
  fs.writeFileSync(f, raw);
  assert.throws(() => deploy(home));
  assert.equal(fs.readFileSync(f, "utf8"), raw);
});
test("no silent MCP loss or restricted mode downgrade", async () => {
  const api = setup({ mode: "exec" });
  await assert.rejects(
    api.dispatch("session/new", { mcpServers: [{ name: "demo" }] }),
    /MCP/,
  );
  await assert.rejects(api.dispatch("session/new", { modeId: "plan" }), /模式/);
  assert.deepEqual(api.calls, []);
  const s = await api.dispatch("session/new");
  await assert.rejects(
    api.dispatch("session/set_mode", { ...s, modeId: "plan" }),
    /模式/,
  );
  await assert.rejects(
    api.dispatch("session/prompt", {
      ...s,
      prompt: [{ type: "text", text: "/plan on" }],
    }),
    /模式/,
  );
});
test("mixed local commands never swallow attachments", async () => {
  const api = setup();
  const s = await api.dispatch("session/new", { cwd: process.cwd() });
  await assert.rejects(
    api.dispatch("session/prompt", {
      ...s,
      prompt: [{ type: "text", text: "/usage" }, { type: "image" }],
    }),
    /附件/,
  );
  assert.deepEqual(api.calls, ["session/new"]);
});
const timeout = Object.assign(
  Error('native request "session/new" timed out after 20ms'),
  { code: -32001 },
);
function setup({ mode = "auto", failure, saved = false } = {}) {
  const calls = [],
    updates = [];
  let cool = false;
  const api = router({
    mode,
    client: { notify: (...v) => updates.push(v) },
    breaker: {
      trip: () => {
        cool = true;
      },
      cooling: () => cool,
    },
    native: () => ({
      async open(_, m) {
        calls.push(m);
        if (failure) throw failure;
        return { sessionId: "native-id" };
      },
      activate() {},
      async close() {
        calls.push("disposed");
      },
      async request(m) {
        calls.push(m);
        throw timeout;
      },
      cancel() {
        calls.push("cancel");
      },
    }),
    exec: {
      has: () => saved,
      rpc: async (m) => {
        calls.push("exec:" + m);
        return { sessionId: "exec-id" };
      },
      shutdown() {},
    },
  });
  return { ...api, calls, updates };
}
test("pre-prompt timeout disposes native first, then cooldown skips second probe", async () => {
  const { dispatch, calls } = setup({ failure: timeout });
  await dispatch("session/new");
  await dispatch("session/new");
  assert.deepEqual(calls, [
    "session/new",
    "disposed",
    "exec:session/new",
    "exec:session/new",
  ]);
});
test("authentication failure and explicit native mode never fall back", async () => {
  for (const cfg of [
    { failure: Object.assign(Error("login"), { code: -32000 }) },
    { mode: "native", failure: timeout },
  ]) {
    const { dispatch, calls } = setup(cfg);
    await assert.rejects(dispatch("session/new"));
    assert.deepEqual(calls, ["session/new", "disposed"]);
  }
});
test("no replay on prompt timeout; cancellation stays native", async () => {
  const { dispatch, calls } = setup();
  const s = await dispatch("session/new");
  await assert.rejects(dispatch("session/prompt", s));
  await dispatch("session/cancel", s);
  assert.deepEqual(calls, ["session/new", "session/prompt", "cancel"]);
});
test("restore is pinned; unknown native session never starts a replacement", async () => {
  const a = setup({ saved: true }),
    b = setup({ failure: timeout });
  await a.dispatch("session/resume", { sessionId: "exec-id" });
  assert.deepEqual(a.calls, ["exec:session/resume"]);
  await assert.rejects(
    b.dispatch("session/resume", { sessionId: "native-id" }),
  );
  assert.deepEqual(b.calls, ["session/resume", "disposed"]);
});
test("backend command is local and does not consume a turn", async () => {
  const { dispatch, calls, updates } = setup({ mode: "exec" });
  const s = await dispatch("session/new");
  await dispatch("session/prompt", {
    ...s,
    prompt: [{ type: "text", text: "/backend" }],
  });
  assert.match(updates[0][1].update.content.text, /exec/);
  assert.deepEqual(calls, ["exec:session/new"]);
});
test("deployment and rollback preserve other settings and both original providers", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "t3-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "tools", "perplexity-computer", "v1.5.0-test");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(home, "userdata"));
  const entry = path.join(dir, "bridge.cjs"),
    config = path.join(home, "userdata", "settings.json");
  fs.writeFileSync(entry, "");
  const provider = (cmd) => ({
    driver: "acpRegistry",
    enabled: true,
    config: { source: "local", commandArgs: [cmd] },
  });
  const old = {
    providerInstances: {
      perplexityComputer: provider(entry),
      perplexityEnhanced: provider("perplexity-computer-acp.mjs"),
      other: { test: 1 },
    },
  };
  fs.writeFileSync(config, JSON.stringify(old));
  const next = deploy(home);
  assert.ok(
    fs.existsSync(
      path.join(path.dirname(next), "vendor", "ichen", "src", "server.mjs"),
    ),
  );
  assert.equal(
    JSON.parse(fs.readFileSync(config)).providerInstances.perplexityEnhanced
      .enabled,
    false,
  );
  assert.equal(deploy(home, true), entry);
  assert.deepEqual(JSON.parse(fs.readFileSync(config)), old);
});
