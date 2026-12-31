const test = require("node:test"),
  assert = require("node:assert/strict");
const { events } = require("../events.cjs"),
  { store } = require("../store.cjs"),
  { run } = require("../turn.cjs");
const { EventEmitter } = require("node:events"),
  { PassThrough } = require("node:stream");
const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
test("session usage allows slow CLI responses without replay", async () => {
  const calls = [];
  const h = require("../cli.cjs").cliHelper((bin, args, opts, cb) => {
    calls.push(opts.timeout);
    cb(null, '{"credits":1}', "");
  });
  assert.equal((await h.getSessionUsage(randomUUID())).data.credits, 1);
  assert.deepEqual(calls, [15000]);
});
test("stream cumulative updates without duplicates, suppress user messages", () => {
  const out = [],
    handle = events((x) => out.push(x), process.cwd());
  for (const [type, markdown] of [
    ["started", "你"],
    ["updated", "你好"],
    ["completed", "你好。"],
    ["completed", "你好。"],
  ])
    handle({
      type: "item." + type,
      item: { id: "1", kind: "answer_markdown", markdown },
    });
  handle({
    type: "item.completed",
    item: { id: "2", kind: "user_message", text: "private" },
  });
  assert.deepEqual(
    out.map((x) => x.content.text),
    ["你", "好", "。"],
  );
});
test("tool IDs stay stable and partial diffs are not full file replacements", () => {
  const out = [],
    handle = events((x) => out.push(x), process.cwd());
  for (const type of ["started", "completed"])
    handle({
      type: "item." + type,
      item: { kind: "step", id: "a", tool_name: "read", title: "Read" },
    });
  handle({
    type: "item.completed",
    item: {
      id: "d",
      kind: "diff",
      path: "demo.txt",
      lines: [{ kind: "add", text: "new" }],
      omitted: 2,
    },
  });
  assert.equal(out[0].toolCallId, out[1].toolCallId);
  assert.equal(out[1].status, "completed");
  assert.match(out[2].content[0].content.text, /\+new.*\n.*2 lines omitted/);
});
test("restore only matching workspace, no prompt stored", (t) => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "store-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const id = randomUUID(),
    thread = randomUUID();
  store(dir).save(id, {
    cwd: dir,
    thread,
    prompt: "private",
    model: "computer",
  });
  const saved = store(dir).restore(id, dir);
  assert.equal(saved.thread, thread);
  assert.ok(!("prompt" in saved));
  assert.throws(() => store(dir).restore(id, process.cwd()));
  assert.throws(() => store(dir).restore("../bad", dir));
});
function mock() {
  const child = new EventEmitter(),
    s = { model: "computer", cwd: process.cwd() },
    thread = randomUUID(),
    stops = [],
    out = [];
  for (const k of ["stdin", "stdout", "stderr"]) child[k] = new PassThrough();
  child.kill = () => {};
  const result = run({
    s,
    cli: "fake",
    launch: () => child,
    emit: (v) => out.push(v),
    save: () => {},
    prompt: "test",
    exec: (_, args, opts, cb) => {
      stops.push(args);
      cb(null);
    },
  });
  const write = (e) => child.stdout.write(JSON.stringify(e) + "\n");
  return { s, thread, child, write, result, stops, out };
}
test("early cancel waits for exact remote ID and calls stop once", async () => {
  const { s, thread, stops, write, result } = mock();
  s.cancel();
  s.cancel();
  assert.equal(stops.length, 0);
  write({ type: "session.started", thread_id: thread });
  assert.equal((await result).stopReason, "cancelled");
  assert.deepEqual(stops, [
    ["computer", "session", "stop", thread, "--yes", "--json"],
  ]);
});
test("split utf8 and trailing event without newline", async () => {
  const { child, result, out } = mock();
  const b = Buffer.from(
    '{"type":"item.completed","item":{"kind":"answer_markdown","id":"a","markdown":"好"}}\n{"type":"turn.completed"}',
  );
  for (const byte of b) child.stdout.write(Buffer.from([byte]));
  child.emit("close", 0);
  assert.equal((await result).stopReason, "end_turn");
  assert.equal(out[0].content.text, "好");
});
test("failed stream is not successful", async () => {
  const { child, result, write } = mock();
  write({ type: "turn.failed", error: { message: "failed" } });
  child.emit("close", 1);
  await assert.rejects(result, /failed/);
});
test("interaction redirects to this Computer session without approving anything", async () => {
  const { child, result, write, thread, stops } = mock();
  write({ type: "session.started", thread_id: thread });
  write({ type: "interaction.requested", kind: "approval" });
  child.emit("close", 5);
  await assert.rejects(result, new RegExp(thread));
  assert.equal(stops.length, 0);
});
test("invalid json cannot masquerade as successful execution", async () => {
  const { child, result, write } = mock();
  child.stdout.write("bad data\n");
  write({ type: "turn.completed" });
  child.emit("close", 0);
  await assert.rejects(result, /JSON/);
});
test("a cancelled remote turn is not a successful answer", async () => {
  const { child, result, write } = mock();
  write({ type: "turn.cancelled" });
  child.emit("close", 130);
  assert.equal((await result).stopReason, "cancelled");
});
