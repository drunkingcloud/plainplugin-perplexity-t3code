const test = require("node:test"),
  assert = require("node:assert/strict");
test("native mode persists across reopen and rejects workspace mismatch", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mode-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { binding } = require("../store.cjs"),
    id = randomUUID();
  binding(id, dir, dir).save("plan");
  assert.equal(binding(id, dir, dir).mode, "plan");
  assert.throws(() => binding(id, process.cwd(), dir));
});
const { randomUUID } = require("node:crypto"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { store, transcript } = require("../store.cjs");
test("list only valid saved sessions in this workspace", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hist-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = store(dir),
    id = randomUUID(),
    thread = randomUUID();
  db.save(id, { cwd: dir, model: "demo", thread });
  fs.writeFileSync(path.join(dir, randomUUID() + ".json"), "{");
  assert.deepEqual(db.list(process.cwd()), []);
  assert.equal(db.list(dir)[0].sessionId, id);
});
test("history excludes tool output and fails closed on foreign task", () => {
  const id = randomUUID(),
    line = (kind) =>
      JSON.stringify({
        task_id: id,
        type: "item",
        kind,
        text: "a",
        markdown: "b",
      });
  assert.deepEqual(
    transcript(
      [line("user_message"), line("tool"), line("answer_markdown")].join("\n"),
      id,
    ).map((x) => x.content.text),
    ["a", "b"],
  );
  assert.throws(() => transcript(line("user_message"), randomUUID()));
});
