const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const {
  createCliHelper,
  resolvePerplexityBin,
} = require("./vendor/ichen/src/cli-helper.mjs");
const { root } = require("./store.cjs");
const { files } = require("./install.cjs");
async function check() {
  const t3 = path.join(os.homedir(), ".t3");
  const cfg = JSON.parse(
    fs.readFileSync(path.join(t3, "userdata", "settings.json"), "utf8"),
  );
  const preview=process.argv.includes("--preview") || process.argv.includes("--beta");
  const key=preview?"perplexityComputerT3Preview":"perplexityComputer";
  const primary = cfg.providerInstances?.[key];
  if (!primary) {
    console.log("未安装 Perplexity Computer。请运行 npm.cmd run deploy");
    process.exitCode = 1;
    return;
  }
  const entry = primary.config.commandArgs[0],
    dir = path.dirname(entry);
  let cached = {};
  try {
    cached = JSON.parse(
      fs.readFileSync(
        path.join(t3, "caches", key+".json"),
        "utf8",
      ),
    );
  } catch {}
  const helper = createCliHelper();
  const [account, device] = await Promise.all([
    helper.getAccountStatus(),
    helper.getDeviceStatus(),
  ]);
  const upstream = "vendor/ichen/src";
  const paths = [
    ...files,
    "vendor/ichen/LICENSE",
    "vendor/ichen/package.json",
    ...fs
      .readdirSync(path.join(__dirname, upstream))
      .map((f) => path.join(upstream, f)),
  ];
  const match = (!process.argv.includes("--beta") || (primary.config.commandArgs[1]==="--backend=native" && primary.config.commandArgs[2]==="--t3-beta")) && paths.every(
    (f) =>
      fs.existsSync(path.join(dir, f)) &&
      fs
        .readFileSync(path.join(dir, f))
        .equals(fs.readFileSync(path.join(__dirname, f))),
  );
  const until =
    (fs.statSync(path.join(root, "native-timeout"), { throwIfNoEntry: false })
      ?.mtimeMs || 0) + 900000;
  console.log({
    version: require("./package.json").version,
    node: process.version,
    cli: resolvePerplexityBin(),
    signedIn: account.data?.signed_in ?? "unknown",
    device: device.data?.state || "unknown",
    provider: primary.displayName,
    enabled: primary.enabled,
    entry,
    match,
    legacyEnabled: cfg.providerInstances.perplexityEnhanced?.enabled,
    cache: cached.status,
    models: cached.models?.length,
    commands: cached.slashCommands?.map((x) => x.name),
    retryAfterSeconds: Math.max(0, Math.ceil((until - Date.now()) / 1000)),
  });
  if (
    !match ||
    !primary.enabled ||
    account.data?.signed_in !== true ||
    device.data?.state !== "connected"
  )
    process.exitCode = 1;
}
check().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
