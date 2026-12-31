const { execFileSync } = require("node:child_process"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const git = (...args) =>
  execFileSync("git", args, { cwd: __dirname, encoding: "utf8" }).trim();
const name = "perplexity-t3code-" + require("./package.json").version;
if (git("status", "--porcelain"))
  throw Error("Commit or review working changes first");
if (
  git("rev-parse", "HEAD:vendor/ichen") !==
  git("rev-parse", "ef720f9e08f4d29e2d18adf8c832013bb8e1c571^{tree}")
)
  throw Error("Review vendor changes first");
const dir = path.join(__dirname, "dist"),
  file = path.join(dir, name + ".zip");
fs.mkdirSync(dir, { recursive: true });
git(
  "archive",
  "--format=zip",
  "--prefix=" + name + "/",
  "--output=" + file,
  "HEAD",
  "--",
  ...require("./install.cjs").files,
  ".gitignore",
  "README.md",
  "README.en.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "LICENSE",
  "AGENTS.md",
  "CHANGELOG.md",
  "docs/*.md",
  "doctor.cjs",
  "install.cjs",
  "upstream.cjs",
  "release.cjs",
  "test/*.cjs",
  "vendor/ichen",
);
console.log(
  file,
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
);
