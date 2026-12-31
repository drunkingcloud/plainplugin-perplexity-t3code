const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { native } = require("../native.cjs");
const { createUpstreamAcp } = require("../vendor/ichen/src/upstream-acp.mjs");

test(
  "IchenDEV integration: Windows-safe mock handles tools, permission denial and diff",
  { timeout: 12000 },
  async (t) => {
    const updates = [],
      requests = [];
    const adapter = native(
      {
        notify(method, p) {
          updates.push(p.update);
        },
        async request(method) {
          requests.push(method);
          return { outcome: { outcome: "selected", optionId: "deny_1" } };
        },
      },
      {
        cliHelper: {
          getModels: async () => [],
          getSkills: async () => [],
          getSessionUsage: async () => ({ ok: false }),
        },
        upstreamFactory: (options) =>
          createUpstreamAcp({
            ...options,
            command: process.execPath,
            args: [
              path.resolve(
                __dirname,
                "../vendor/ichen/tests/fake-upstream-acp.mjs",
              ),
            ],
          }),
      },
    );
    t.after(() => adapter.close());
    const { sessionId } = await adapter.open(
      { protocolVersion: 1, clientCapabilities: {} },
      "session/new",
      { cwd: process.cwd(), mcpServers: [] },
      5000,
    );
    adapter.activate();
    const result = await adapter.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "TRIGGER_PERM" }],
    });
    assert.equal(result.stopReason, "end_turn");
    assert.deepEqual(requests, ["session/request_permission"]);
    assert.ok(updates.some((x) => x.content?.text?.includes("deny_1")));
    assert.ok(
      updates.some(
        (x) =>
          x.sessionUpdate === "tool_call_update" &&
          x.content[0].type === "diff",
      ),
    );
  },
);
