const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { pathToFileURL } = require("node:url");
const { prepare, skillInput } = require("../content.cjs");
const { events } = require("../events.cjs");
test("inline files and images are private per turn, names sanitized and staging removed", () => {
  const dir = prepare(
    [
      { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
      {
        type: "resource",
        resource: { uri: "file:///../project/note.txt", text: "内容" },
      },
    ],
    process.cwd(),
  );
  try {
    assert.equal(dir.files.length, 2);
    assert.equal(fs.readFileSync(dir.files[1], "utf8"), "内容");
    assert.match(dir.files[0], /\.png$/);
  } finally {
    dir.cleanup();
  }
  assert.ok(!fs.existsSync(dir.files[0]));
});
test("disallow remote links, out-of-tree files, malformed base64, unsupported types and oversize", () => {
  const cwd = process.cwd();
  for (const b of [
    { type: "resource_link", uri: "https://example.com" },
    { type: "resource_link", uri: pathToFileURL(os.tmpdir()).href },
    { type: "audio" },
    { type: "image", mimeType: "image/png", data: "!" },
    { type: "resource", resource: { text: "x".repeat(1024 * 1024 * 21) } },
  ])
    assert.throws(() => prepare([b], cwd));
  const f = prepare(
    [
      {
        type: "resource_link",
        uri: pathToFileURL(path.join(cwd, "package.json")).href,
      },
    ],
    cwd,
  );
  try {
    assert.equal(f.files.length, 1);
  } finally {
    f.cleanup();
  }
});
test("skills validated against live catalog, never silently invoked on resume", () => {
  const skills = [{ name: "example" }];
  assert.deepEqual(skillInput("/skill example do this", skills, false), {
    skill: "example",
    text: "do this",
  });
  assert.throws(() => skillInput("/skill nonexistent do this", skills, false));
  assert.throws(() => skillInput("$example do this", skills, true));
});
test("only reported session credits are emitted, never invented totals", () => {
  const out = [],
    handle = events((e) => out.push(e), process.cwd());
  handle({ type: "turn.usage", credits: null });
  handle({ type: "turn.usage", credits: 7, turn_credits: 3, stable: true });
  assert.equal(out.length, 1);
  assert.equal(out[0].cost.amount, 7);
});
