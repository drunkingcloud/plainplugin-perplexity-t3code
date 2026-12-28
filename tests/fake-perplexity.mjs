#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2).filter((a) => a !== "--non-interactive");
const logFile = process.env.FAKE_CLI_LOG;
if (logFile) {
  appendFileSync(logFile, `${JSON.stringify(args)}\n`);
}

function outJson(value, code = 0) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exit(code);
}

const signedIn = process.env.FAKE_SIGNED_OUT !== "1";

if (args[0] === "account" && args[1] === "status") {
  outJson(
    signedIn
      ? { signed_in: true, email: "dev@example.com", capabilities: { plan: "max" } }
      : { signed_in: false, email: null, capabilities: { plan: null } },
  );
}

if (args[0] === "device" && args[1] === "status") {
  outJson({ state: process.env.FAKE_DEVICE_STATE || "online" });
}

if (args[0] === "device" && args[1] === "list") {
  outJson({ devices: [{ id: "dev-1", name: "MacBook Pro", state: "online" }] });
}

if (args[0] === "device" && args[1] === "connect") {
  process.stdout.write("connected\n");
  process.exit(0);
}

if (args[0] === "logout") {
  outJson({ logged_out: true });
}

if (args[0] === "computer" && args[1] === "models") {
  outJson({
    modes: [
      {
        mode: "best",
        label: "Best",
        description: "Auto-selected model",
        default: true,
        efforts: ["low", "medium", "high"],
        default_effort: "medium",
      },
    ],
    models: [
      {
        model: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        description: "Anthropic frontier model",
        default: false,
        efforts: ["low", "high"],
        default_effort: "high",
      },
      {
        model: "sonar-fast",
        label: "Sonar Fast",
        description: "No reasoning toggle",
        default: false,
        efforts: [],
      },
    ],
  });
}

if (args[0] === "computer" && args[1] === "skills") {
  outJson({
    skills: [
      { name: "research-web", description: "Deep web research skill" },
      { name: "code-audit", description: "Audit repository code" },
    ],
  });
}

if (args[0] === "computer" && args[1] === "usage") {
  outJson({ remaining_credits: 123.5, plan: "max" });
}

if (args[0] === "computer" && args[1] === "session") {
  const sub = args[2];
  const sessionId = args[3];
  if (sub === "usage") {
    outJson({ session_id: sessionId, credits: 12.5, turn_credits: 2.25 });
  }
  if (sub === "diff") {
    process.stdout.write("--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-old\n+new\n");
    process.exit(0);
  }
  if (sub === "prs") {
    outJson({ pull_requests: [{ number: 42, title: "Add ACP bridge" }] });
  }
  if (sub === "rename") {
    outJson({ session_id: sessionId, title: args[args.indexOf("--title") + 1] || "" });
  }
  if (sub === "delete") {
    outJson({ deleted: true, session_id: sessionId });
  }
}

if (args[0] === "computer" && args[1] === "app-server" && args[2] === "--stdio") {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    const msg = JSON.parse(trimmed);
    if (msg.method === "initialize") {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, serverInfo: { name: "perplexity", version: "fake" } } })}\n`,
      );
      return;
    }
    if (msg.method === "thread/fork") {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { thread: { taskId: `forked-${msg.params.taskId}` } } })}\n`,
      );
    }
  });
  rl.on("close", () => process.exit(0));
} else {
  outJson({ error: `unexpected args: ${args.join(" ")}` }, 2);
}
