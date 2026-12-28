#!/usr/bin/env node
import { runInteractiveLogin } from "../src/login.mjs";
import { createAcpServer } from "../src/server.mjs";

const VERSION = "0.1.0";

function printHelp() {
  process.stdout.write(
    [
      "Usage: perplexity-computer-acp [OPTIONS]",
      "",
      "Options:",
      "  --stdio        Serve ACP v1 over stdin/stdout (default)",
      "  --login        Sign in to Perplexity and connect this device",
      "  -V, --version  Print version",
      "  -h, --help     Print help",
      "",
    ].join("\n"),
  );
}

const args = process.argv.slice(2);

if (args.includes("-V") || args.includes("--version")) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}

if (args.includes("-h") || args.includes("--help")) {
  printHelp();
  process.exit(0);
}

if (args.includes("--login")) {
  const code = await runInteractiveLogin();
  process.exit(code);
}

const server = createAcpServer({
  input: process.stdin,
  output: process.stdout,
});

let shuttingDown = false;
async function shutdown(code = 0) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  try {
    await server.dispose();
  } finally {
    process.exit(code);
  }
}

process.on("SIGINT", () => {
  void shutdown(130);
});
process.on("SIGTERM", () => {
  void shutdown(143);
});
server.peer.onClose(() => {
  void shutdown(0);
});
