const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const { version } = require("./package.json");
const files = [
  "package.json",
  "bridge.cjs",
  "native.cjs",
  "router.cjs",
  "exec.cjs",
  "turn.cjs",
  "events.cjs",
  "content.cjs",
  "store.cjs",
];

function deploy(home, rollback = false) {
  const dir = path.join(home, "tools", "perplexity-computer");
  const settings = path.join(home, "userdata", "settings.json");
  const raw = fs.readFileSync(settings, "utf8"),
    cfg = JSON.parse(raw);
  const { perplexityComputer: primary, perplexityEnhanced: extra } =
    cfg.providerInstances;
  assert(
    primary?.driver === "acpRegistry" && primary.config.source === "local",
    "Expected local perplexityComputer",
  );
  const args = primary.config.commandArgs,
    current = args[0];
  function validate(file) {
    assert(
      path.dirname(path.dirname(file)) === dir &&
        path.basename(file) === "bridge.cjs" &&
        /^v[\w.-]+$/.test(path.basename(path.dirname(file))),
      "Unexpected provider path",
    );
    fs.accessSync(file);
  }
  assert(args.length === 1, "Unexpected provider arguments");
  validate(current);
  const release = "v" + version + "-" + Date.now();
  const target = path.join(dir, release);
  const previous = "previous.json";
  const isExtra =
    extra?.driver === "acpRegistry" &&
    extra.config.source === "local" &&
    path.basename(extra.config.commandArgs?.[0] || "") ===
      "perplexity-computer-acp.mjs";
  if (rollback) {
    const saved = JSON.parse(
      fs.readFileSync(path.join(path.dirname(current), previous), "utf8"),
    );
    validate(saved.entry);
    primary.config.commandArgs = [saved.entry];
    if (
      isExtra &&
      extra.config.commandArgs[0] === saved.extraPath &&
      extra.enabled === false
    )
      extra.enabled = saved.enabled;
  } else {
    fs.mkdirSync(target);
    for (const f of files)
      fs.copyFileSync(path.join(__dirname, f), path.join(target, f));
    for (const f of ["src", "LICENSE", "package.json"]) {
      const item = path.join("vendor", "ichen", f);
      fs.cpSync(path.join(__dirname, item), path.join(target, item), {
        recursive: true,
      });
    }
    const saved = { entry: current };
    if (isExtra) {
      saved.extraPath = extra.config.commandArgs[0];
      saved.enabled = extra.enabled;
      extra.enabled = false;
    }
    fs.writeFileSync(path.join(target, previous), JSON.stringify(saved));
    primary.config.commandArgs = [path.join(target, "bridge.cjs")];
    validate(primary.config.commandArgs[0]);
  }
  const backup = settings + ".before-" + release + ".bak",
    tmp = backup + ".tmp";
  fs.copyFileSync(settings, backup, fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { flag: "wx" });
  assert.equal(
    fs.readFileSync(settings, "utf8"),
    raw,
    "Settings changed; retry",
  );
  fs.renameSync(tmp, settings);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), cfg);
  return primary.config.commandArgs[0];
}
if (require.main === module)
  console.log(
    deploy(path.join(os.homedir(), ".t3"), process.argv.includes("--rollback")),
  );
module.exports = { deploy, files };
