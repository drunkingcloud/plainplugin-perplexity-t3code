const { execFile } = require("node:child_process");
const { createCliHelper } = require("./vendor/ichen/src/cli-helper.mjs");
function cliHelper(launch = execFile) {
  return createCliHelper({
    execFileImpl(bin, args, opts, done) {
      const timeout = args.includes("usage")
        ? Math.max(15000, opts.timeout)
        : opts.timeout;
      return launch(bin, args, { ...opts, timeout }, done);
    },
  });
}
module.exports = { cliHelper };
