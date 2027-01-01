const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readHost } = require("./t3-host-probe.cjs");
const registration = { type: "acp", serverId: "t3-code", name: "t3-code" };
function mock({ stale = false, timeout = false, direct = false } = {}) {
  const tools = [], title = "fixture-" + randomUUID();
  let closed = false;
  return {
    title, tools,
    notify() {},
    async request(method, params) {
      if (method === "mcp/connect") return { connectionId: "fixture" };
      if (method === "mcp/disconnect") { closed = true; return {}; }
      if (closed && !stale)
        throw Object.assign(Error("closed"), { code: timeout ? -32001 : -32602 });
      if (params.method === "initialize") return { capabilities: { tools: {} } };
      if (params.method === "tools/list") return { tools:
        (direct ? ["t3_thread_list"] : ["delegate_task","tool_search","tool_call"]).map(name=>({name})) };
      tools.push(params.params);
      if (params.params.name === "tool_search")
        return { structuredContent: { tools: [{name:"t3_thread_list"}] } };
      return { structuredContent: { threads: [{title, messages:["private"]}] } };
    },
  };
}
test("no connection on ambiguous, mixed or executable registrations", async () => {
  const never = { request() { assert.fail("unexpected connection"); } };
  for (const servers of [[], [registration, registration], [{ ...registration, command:"node" }],
    [{...registration, type:"http"}], [{...registration, serverId:"other"}]])
    await assert.rejects(readHost(never, servers), /unsupported-registration/);
});
test("direct and deferred discovery never call a write tool or project messages", async () => {
  for (const direct of [false,true]) {
    const peer=mock({direct}), result=await readHost(peer,[registration]);
    assert.equal(result.proof, peer.title);
    assert.equal(result.closed,true);
    assert(!JSON.stringify(result).includes("private"));
    const action={name:"t3_thread_list",arguments:{limit:1}};
    assert.deepEqual(peer.tools,direct?[action]:[
      {name:"tool_search",arguments:{query:"t3_thread_list"}},
      {name:"tool_call",arguments:action},
    ]);
  }
});
test("neither continued access nor timeout qualifies as confirmed rejection", async () => {
  for (const mode of [{stale:true},{timeout:true}])
    assert.equal((await readHost(mock(mode),[registration])).closed,false);
});
