// One isolated IchenDEV server per native session. Closing a timed-out probe
// cannot terminate an unrelated conversation. Keep vendor/ichen unmodified.
const { PassThrough } = require("node:stream");
const { JsonRpcPeer } = require("./vendor/ichen/src/jsonrpc.mjs");
const { createAcpServer } = require("./vendor/ichen/src/server.mjs");

function native(client, options = {}) {
  const input = new PassThrough(),
    output = new PassThrough();
  const server = createAcpServer({ ...options, input, output });
  const peer = new JsonRpcPeer(output, input, { label: "native" });
  let active = false,
    disposed = false;
  const queue = [];
  peer.onAnyNotification((method, params) => {
    if (disposed) return;
    if (active) client.notify(method, params);
    else queue.push([method, params]);
  });
  peer.onRequest("session/request_permission", (params) => {
    if (!active || disposed) return { outcome: { outcome: "cancelled" } };
    return client.request("session/request_permission", params);
  });
  return {
    async open(init, method, params, timeout) {
      await peer.request("initialize", init, timeout);
      return peer.request(method, params, timeout);
    },
    activate() {
      active = true;
      for (const [method, params] of queue) client.notify(method, params);
      queue.length = 0;
    },
    request(method, params) {
      return peer.request(
        method,
        params,
        method === "session/prompt" ? 0 : 15000,
      );
    },
    cancel(params) {
      peer.notify("session/cancel", params);
    },
    async close() {
      disposed = true;
      peer.close();
      await server.dispose();
      input.destroy();
      output.destroy();
    },
  };
}
module.exports = { native };
