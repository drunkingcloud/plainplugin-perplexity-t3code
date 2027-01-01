const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const { version } = require("./package.json");
const files = [
  "package.json",
  "bridge.cjs",
  "cli.cjs",
  "native.cjs",
  "prompt-budget.cjs",
  "router.cjs",
  "t3-preview.cjs",
  "beta.cjs","beta-host.cjs","codex-policy.cjs","ledger.cjs",
  "exec.cjs",
  "turn.cjs",
  "events.cjs",
  "content.cjs",
  "store.cjs",
];

function deploy(home, rollback = false, preview = false, beta=false) {
  preview=preview || beta;
  const key=preview?"perplexityComputerT3Preview":"perplexityComputer";
  const dir = path.join(home, "tools", preview?"perplexity-computer-t3-preview":"perplexity-computer");
  const flags=preview?["--backend=native",beta?"--t3-beta":"--t3-read-preview"]:[];
  const settings = path.join(home, "userdata", "settings.json");
  assert(fs.existsSync(path.dirname(settings)), "Start T3 Code first");
  const exists = fs.existsSync(settings);
  const raw = exists ? fs.readFileSync(settings, "utf8") : "{}",
    cfg = JSON.parse(raw.replace(/^\uFEFF/, ""));
  assert(cfg && typeof cfg === "object" && !Array.isArray(cfg));
  const hadProviders = Object.hasOwn(cfg, "providerInstances");
  if (!hadProviders) cfg.providerInstances = {};
  assert(
    cfg.providerInstances &&
      typeof cfg.providerInstances === "object" &&
      !Array.isArray(cfg.providerInstances),
  );
  const fresh = !Object.hasOwn(cfg.providerInstances, key);
  if (fresh) {
    assert(!rollback, "No Perplexity Computer installation");
    cfg.providerInstances[key] = {
      driver: "acpRegistry",
      displayName: preview?"Perplexity Computer (T3 Read Preview)":"Perplexity Computer",
      enabled: true,
      config: {
        source: "local",
        commandPath: process.execPath,
        commandArgs: [],
      },
    };
  }
  const primary=cfg.providerInstances[key], extra=cfg.providerInstances.perplexityEnhanced;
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
  if (!fresh) {
    if(preview)assert(args.length===3 && args[1]==="--backend=native" && ["--t3-beta","--t3-read-preview"].includes(args[2]),"Unexpected provider arguments");
    else assert.deepEqual(args.slice(1),flags,"Unexpected provider arguments");
    validate(current);
  }
  const release =
    "v" +
    version +
    "-" +
    Date.now() +
    "-" +
    require("node:crypto").randomUUID().slice(0, 8);
  const target = path.join(dir, release);
  const previous = "previous.json";
  const isExtra =
    !preview && extra?.driver === "acpRegistry" &&
    extra.config.source === "local" &&
    path.basename(extra.config.commandArgs?.[0] || "") ===
      "perplexity-computer-acp.mjs";
  if (rollback) {
    const saved = JSON.parse(
      fs.readFileSync(path.join(path.dirname(current), previous), "utf8"),
    );
    if (rollback === "uninstall" || saved.entry === null) {
      delete cfg.providerInstances[key];
      if (
        saved.hadProviders === false &&
        !Object.keys(cfg.providerInstances).length
      )
        delete cfg.providerInstances;
    } else {
      validate(saved.entry);
      if(preview){
        assert(["--t3-beta","--t3-read-preview"].includes(saved.previewFlag??"--t3-read-preview"));
        flags[1]=saved.previewFlag??"--t3-read-preview";
        primary.displayName=saved.displayName??"Perplexity Computer (T3 Read Preview)";
      }
      primary.config.commandArgs = [saved.entry,...flags];
    }
    if (
      isExtra &&
      extra.config.commandArgs[0] === saved.extraPath &&
      extra.enabled === false
    )
      extra.enabled = saved.enabled;
  } else {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(target);
    for (const f of files)
      fs.copyFileSync(path.join(__dirname, f), path.join(target, f));
    for (const f of ["src", "LICENSE", "package.json"]) {
      const item = path.join("vendor", "ichen", f);
      fs.cpSync(path.join(__dirname, item), path.join(target, item), {
        recursive: true,
      });
    }
    const saved = { entry: current ?? null, hadProviders };
    if(preview){
      saved.previewFlag=args[2];
      saved.displayName=primary.displayName;
      primary.displayName=beta?"Perplexity Computer (Codex Beta)":"Perplexity Computer (T3 Read Preview)";
    }
    if (isExtra) {
      saved.extraPath = extra.config.commandArgs[0];
      saved.enabled = extra.enabled;
      extra.enabled = false;
    }
    fs.writeFileSync(path.join(target, previous), JSON.stringify(saved));
    primary.config.commandArgs = [path.join(target, "bridge.cjs"),...flags];
    validate(primary.config.commandArgs[0]);
  }
  const backup = settings + ".before-" + release + ".bak",
    tmp = backup + ".tmp";
  if (exists) fs.copyFileSync(settings, backup, fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { flag: "wx" });
  assert.equal(
    exists
      ? fs.readFileSync(settings, "utf8")
      : fs.existsSync(settings)
        ? null
        : "{}",
    raw,
    "Settings changed; retry",
  );
  fs.renameSync(tmp, settings);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), cfg);
  return (
    cfg.providerInstances?.[key]?.config.commandArgs[0] ?? null
  );
}
if (require.main === module)
  console.log(
    deploy(
      path.join(os.homedir(), ".t3"),
      process.argv.includes("--uninstall")
        ? "uninstall"
        : process.argv.includes("--rollback"),
      process.argv.includes("--preview"),
      process.argv.includes("--beta"),
    ) ?? "Provider removed; backups retained",
  );
module.exports = { deploy, files };
