const fs = require("node:fs"),
  path = require("node:path");
const { root } = require("./store.cjs");
const { native } = require("./native.cjs");
const exec = require("./exec.cjs");
const { JsonRpcPeer } = require("./vendor/ichen/src/jsonrpc.mjs");
const { router, methods } = require("./router.cjs");
const client = new JsonRpcPeer(process.stdin, process.stdout);
const mode =
  process.argv.find((a) => a.startsWith("--backend="))?.slice(10) ||
  process.env.PPLX_T3_BACKEND ||
  "auto";
const file = path.join(root, "native-timeout");
const breaker = {
  cooling() {
    try {
      const age = Date.now() - fs.statSync(file).mtimeMs;
      return age >= 0 && age < 15 * 60 * 1000;
    } catch {
      return false;
    }
  },
  trip() {
    try {
      fs.writeFileSync(file, "native session timeout\n");
    } catch {}
  },
};
const beta=process.argv.includes("--t3-beta");
const api = router({ client, exec, native, mode, breaker, beta, preview:beta || process.argv.includes("--t3-read-preview") });
for (const method of methods)
  client.onRequest(method, (p) => api.dispatch(method, p));
client.onNotification("session/cancel", (p) =>
  api.dispatch("session/cancel", p),
);
client.onClose(() => void api.shutdown());
process.stdin.once("end", () => void api.shutdown());
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    await api.shutdown();
    process.stdin.destroy();
  });
