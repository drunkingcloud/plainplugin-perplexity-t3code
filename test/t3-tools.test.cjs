const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { respond } = require("./mcp-probe.cjs");
const { project, validate } = require("./t3-read-probe.cjs");

test("the MCP fixture advertises one no-argument, read-only tool", () => {
  const { tools } = respond("tools/list", {}, "demo");
  assert.equal(tools.length, 1);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  const params = { name: tools[0].name, arguments: {} };
  assert.equal(respond("tools/call", params, "demo").content[0].text, "demo");
  assert.equal(respond("tools/call", { ...params, arguments: { dir: "." } }), undefined);
  assert.equal(respond("tools/call", { name: "delegate_task" }), undefined);
  assert.equal(respond("resources/list", {}), undefined);
});
const binding = { threadId: "mcp:" + randomUUID(), projectId: randomUUID() };
const thread = {
  ...binding, providerInstanceId: "perplexityComputer", parentThreadId: null,
  title: "ACP-PROOF-0123456789abcdef0123", status: "completed", runCount: 1,
  link: "private link", latestRunId: "private run",
};
const result = { thread, messages: [], error: null };
test("the fixture discloses only status and synthetic proof", () => {
  assert.deepEqual(project(binding, result), {
    status: "completed", proof: "0123456789abcdef0123",
  });
});
test("reject unexpected scope, state, metadata or content", () => {
  for (const patch of [
    { projectId: randomUUID() }, { threadId: "mcp:" + randomUUID() },
    { title: "another title" }, { status: "running" }, { runCount: 2 },
    { parentThreadId: "parent" }, { providerInstanceId: "other" },
  ]) assert.throws(() => project(binding, { ...result, thread: { ...thread, ...patch } }));
  assert.throws(() => project(binding, { ...result, messages: ["private"] }));
  assert.throws(() => project(binding, { ...result, error: "private" }));
});
test("only exact T3 synthetic thread identifiers are accepted", () => {
  for (const bad of [null, "", "mcp:", binding.threadId + " --messages 1", "other:" + randomUUID()])
    assert.throws(() => validate({ ...binding, threadId: bad }));
});
