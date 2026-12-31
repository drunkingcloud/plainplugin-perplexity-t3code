import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolvePerplexityBin } from "../src/cli-helper.mjs";
import { JsonRpcPeer } from "../src/jsonrpc.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BIN_PATH = join(__dirname, "..", "bin", "perplexity-computer-acp.mjs");
const FAKE_UPSTREAM = join(__dirname, "fake-upstream-acp.mjs");
const FAKE_CLI = join(__dirname, "fake-perplexity.mjs");
const REAL_PERPLEXITY = resolvePerplexityBin();

function startBridge(extraEnv = {}) {
  const child = spawn(process.execPath, [BIN_PATH, "--stdio"], {
    env: {
      ...process.env,
      ...extraEnv,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const stderrChunks = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

  const notifications = [];
  const peer = new JsonRpcPeer(child.stdout, child.stdin, { label: "test-client" });
  peer.onAnyNotification((method, params) => {
    notifications.push({ method, params });
  });

  const waitForNotification = async (predicate, timeoutMs = 4000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = notifications.find(predicate);
      if (hit) {
        return hit;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Timed out waiting for notification. Seen: ${JSON.stringify(notifications.slice(-10))}`);
  };

  const stop = async () => {
    peer.close();
    try {
      child.stdin.end();
    } catch {
      // Ignore.
    }
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore.
          }
          resolve();
        }, 2500);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };

  return {
    child,
    peer,
    notifications,
    waitForNotification,
    stop,
    getStderr: () => stderrChunks.join(""),
  };
}

function makeTempLog() {
  const dir = mkdtempSync(join(tmpdir(), "pplx-acp-test-"));
  return { dir, logFile: join(dir, "cli.log") };
}

test("negotiates ACP v1 with full capabilities and no v2 info key", async () => {
  const { peer, stop, getStderr } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
  });
  try {
    const init = await peer.request("initialize", {
      protocolVersion: 2,
      info: { name: "t3-code", version: "0.0.0" },
      capabilities: { auth: { terminal: {} }, elicitation: { url: {}, form: {} } },
      clientInfo: { name: "t3-code", version: "0.0.0" },
      clientCapabilities: { auth: { terminal: true } },
    });

    assert.equal(init.protocolVersion, 1);
    assert.equal("info" in init, false, "must omit top-level info so T3 uses ACP v1");
    assert.equal(init.agentInfo.name, "perplexity-computer");
    assert.equal(init.agentCapabilities.loadSession, true);
    assert.equal(init.agentCapabilities.promptCapabilities.image, true);
    assert.equal(init.agentCapabilities.promptCapabilities.embeddedContext, true);
    assert.ok(init.agentCapabilities.sessionCapabilities.fork);
    assert.ok(init.agentCapabilities.sessionCapabilities.delete);
    assert.ok(init.agentCapabilities.sessionCapabilities.additionalDirectories);
    assert.ok(init.agentCapabilities.auth.logout);
    assert.equal(init.authMethods.length, 2);
    assert.deepEqual(
      init.authMethods.map((m) => [m.id, m.type]),
      [
        ["perplexity-terminal-login", "terminal"],
        ["perplexity-cli-auth", "agent"],
      ],
    );
    assert.equal(getStderr(), "");
  } finally {
    await stop();
  }
});

test("propagates -32000 on signed-out session/new and validates authenticate", async () => {
  const { dir, logFile } = makeTempLog();
  const { peer, stop } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
    FAKE_SIGNED_OUT: "1",
    FAKE_CLI_LOG: logFile,
  });
  try {
    await peer.request("initialize", { protocolVersion: 1, clientCapabilities: { auth: { terminal: true } } });
    await assert.rejects(
      () => peer.request("session/new", { cwd: "/tmp", mcpServers: [{ name: "t3", command: "/bin/echo" }] }),
      (err) => err.code === -32000 && err.data?.reason === "signInRequired",
    );
    await assert.rejects(
      () => peer.request("authenticate", { methodId: "perplexity-cli-auth" }),
      (err) => err.code === -32000 && err.data?.reason === "signInRequired",
    );
    await assert.rejects(
      () => peer.request("authenticate", { methodId: "unknown" }),
      (err) => err.code === -32602,
    );
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("authenticate succeeds when signed in and connects offline device", async () => {
  const { dir, logFile } = makeTempLog();
  const { peer, stop } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
    FAKE_DEVICE_STATE: "offline",
    FAKE_CLI_LOG: logFile,
  });
  try {
    await peer.request("initialize", { protocolVersion: 1 });
    const res = await peer.request("authenticate", { methodId: "perplexity-cli-auth" });
    assert.deepEqual(res, {});
    const calls = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(calls.some((c) => c[0] === "device" && c[1] === "connect"));
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizes session/new, merges models/efforts/modes, tags skills, handles images and turn-1 context", async () => {
  const { dir, logFile } = makeTempLog();
  const { peer, notifications, waitForNotification, stop } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
    FAKE_CLI_LOG: logFile,
  });
  let savedImagePath = null;
  try {
    await peer.request("initialize", { protocolVersion: 1 });
    const created = await peer.request("session/new", {
      cwd: "/tmp",
      systemPrompt: "SYSTEM_RULE_ALPHA",
      additionalDirectories: ["/extra/repo-a"],
      mcpServers: [{ name: "t3", command: "/bin/echo", args: [], env: [] }],
    });

    assert.equal(created.sessionId, "sess-1");
    assert.ok(created.configOptions.some((o) => o.id === "mode" && o.category === "mode" && o.currentValue === "code"));
    assert.deepEqual(
      created.modes.availableModes.map((m) => m.id),
      ["code", "plan"],
    );
    assert.equal(created.models.currentModelId, "best");
    const claude = created.models.availableModels.find((m) => m.modelId === "claude-sonnet-5-5");
    assert.equal(claude._meta.supportsReasoningEffort, true);
    assert.equal(claude._meta.reasoningEffort, "high");
    assert.deepEqual(claude._meta.reasoningEfforts, [
      { value: "low", label: "low" },
      { value: "high", label: "high" },
    ]);
    const sonar = created.models.availableModels.find((m) => m.modelId === "sonar-fast");
    assert.equal(sonar._meta.supportsReasoningEffort, false);

    const cmdUpdate = await waitForNotification(
      (n) =>
        n.method === "session/update" &&
        n.params.update.sessionUpdate === "available_commands_update" &&
        n.params.update.availableCommands.some((c) => c.name === "code-audit"),
    );
    const cmds = cmdUpdate.params.update.availableCommands;
    const research = cmds.find((c) => c.name === "research-web");
    const audit = cmds.find((c) => c.name === "code-audit");
    const rename = cmds.find((c) => c.name === "rename");
    assert.equal(research._meta["cognition.ai/category"], "Skills");
    assert.equal(audit._meta["cognition.ai/category"], "Skills");
    assert.equal(rename.input.hint, "<new title>");
    for (const expected of ["status", "usage", "open", "diff", "prs", "devices", "plan", "rename"]) {
      assert.ok(cmds.some((c) => c.name === expected), `missing builtin /${expected}`);
    }

    const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64").toString("base64");
    const prompt1 = await peer.request("session/prompt", {
      sessionId: "sess-1",
      prompt: [
        { type: "text", text: "Check screenshot" },
        { type: "image", data: tinyPng, mimeType: "image/png" },
      ],
    });
    assert.equal(prompt1.stopReason, "end_turn");

    const echo1 = notifications.find(
      (n) =>
        n.method === "session/update" &&
        n.params.update.sessionUpdate === "agent_message_chunk" &&
        n.params.update.content.text.startsWith("ECHO:"),
    );
    assert.ok(echo1, "expected ECHO message");
    const text1 = echo1.params.update.content.text;
    assert.ok(text1.includes("SYSTEM_RULE_ALPHA"));
    assert.ok(text1.includes("/extra/repo-a"));
    assert.ok(text1.includes("resource_link:file://"));
    const pathMatch = /Attached image saved locally at: ([^\]]+)/.exec(text1);
    assert.ok(pathMatch, "expected saved local image path");
    savedImagePath = pathMatch[1];
    assert.equal(existsSync(savedImagePath), true);
    assert.equal(statSync(savedImagePath).mode & 0o777, 0o600);

    // Wait for non-blocking usage_update after turn completion.
    const usageNote = await waitForNotification(
      (n) => n.method === "session/update" && n.params.update.sessionUpdate === "usage_update",
    );
    assert.equal(usageNote.params.update.cost.amount, 2.25);
    assert.equal(usageNote.params.update.cost.currency, "credits");

    // Verify thought, plan, and tool_call diff updates streamed through.
    assert.ok(notifications.some((n) => n.params?.update?.sessionUpdate === "agent_thought_chunk"));
    assert.ok(notifications.some((n) => n.params?.update?.sessionUpdate === "plan"));
    assert.ok(notifications.some((n) => n.params?.update?.sessionUpdate === "tool_call_update"));

    // Turn 2 must NOT re-inject systemPrompt or additionalDirectories.
    notifications.length = 0;
    await peer.request("session/prompt", {
      sessionId: "sess-1",
      prompt: [{ type: "text", text: "Second turn" }],
    });
    const echo2 = notifications.find(
      (n) =>
        n.method === "session/update" &&
        n.params.update.sessionUpdate === "agent_message_chunk" &&
        n.params.update.content.text.startsWith("ECHO:"),
    );
    assert.ok(echo2);
    assert.equal(echo2.params.update.content.text.includes("SYSTEM_RULE_ALPHA"), false);
    assert.equal(echo2.params.update.content.text.includes("/extra/repo-a"), false);
  } finally {
    await stop();
    if (savedImagePath) {
      assert.equal(existsSync(savedImagePath), false, "temp attachment dir should be cleaned up on dispose");
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plan mode auto-rejects mutating permission requests while code mode forwards them", async () => {
  const { peer, notifications, stop } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
  });
  let forwardedCount = 0;
  peer.onRequest("session/request_permission", async (params) => {
    forwardedCount += 1;
    return { outcome: { outcome: "selected", optionId: params.options[0].optionId } };
  });

  try {
    await peer.request("initialize", { protocolVersion: 1 });
    await peer.request("session/new", { cwd: "/tmp", mcpServers: [] });

    // Code mode forwards permission request to client.
    await peer.request("session/prompt", {
      sessionId: "sess-1",
      prompt: [{ type: "text", text: "TRIGGER_PERM in code" }],
    });
    assert.equal(forwardedCount, 1);
    assert.ok(
      notifications.some((n) => n.params?.update?.content?.text?.includes('"optionId":"allow_1"')),
    );

    // Switch to Plan mode via session/set_mode.
    notifications.length = 0;
    await peer.request("session/set_mode", { sessionId: "sess-1", modeId: "plan" });
    assert.ok(
      notifications.some(
        (n) => n.params?.update?.sessionUpdate === "current_mode_update" && n.params.update.currentModeId === "plan",
      ),
    );

    await peer.request("session/prompt", {
      sessionId: "sess-1",
      prompt: [{ type: "text", text: "TRIGGER_PERM in plan" }],
    });
    assert.equal(forwardedCount, 1, "plan mode must auto-reject without forwarding");
    assert.ok(notifications.some((n) => n.params?.update?.content?.text?.includes("[Plan Mode]")));
    assert.ok(notifications.some((n) => n.params?.update?.content?.text?.includes('"optionId":"deny_1"')));
    assert.ok(
      notifications.some(
        (n) =>
          n.params?.update?.sessionUpdate === "agent_thought_chunk" &&
          n.params.update.content.text.includes("Plan mode blocked"),
      ),
    );
  } finally {
    await stop();
  }
});

test("supports session/fork, session/set_model, session/delete, logout, and local slash commands", async () => {
  const { dir, logFile } = makeTempLog();
  const { peer, notifications, stop } = startBridge({
    PERPLEXITY_BIN: FAKE_CLI,
    PERPLEXITY_ACP_UPSTREAM_CMD: FAKE_UPSTREAM,
    FAKE_CLI_LOG: logFile,
  });
  try {
    await peer.request("initialize", { protocolVersion: 1 });
    await peer.request("session/new", { cwd: "/tmp", mcpServers: [] });

    await peer.request("session/set_model", { sessionId: "sess-1", modelId: "claude-sonnet-5-5" });
    const setOpt = await peer.request("session/set_config_option", {
      sessionId: "sess-1",
      configId: "mode",
      value: "plan",
    });
    assert.equal(setOpt.configOptions.find((o) => o.id === "mode").currentValue, "plan");

    // Local slash commands
    const runSlash = async (text) => {
      notifications.length = 0;
      const res = await peer.request("session/prompt", {
        sessionId: "sess-1",
        prompt: [{ type: "text", text }],
      });
      assert.equal(res.stopReason, "end_turn");
      return notifications
        .filter((n) => n.params?.update?.sessionUpdate === "agent_message_chunk")
        .map((n) => n.params.update.content.text)
        .join("");
    };

    assert.ok((await runSlash("/status")).includes("dev@example.com"));
    assert.ok((await runSlash("/usage")).includes("123.5"));
    assert.ok((await runSlash("/open")).includes("sess-1"));
    assert.ok((await runSlash("/devices")).includes("MacBook Pro"));
    assert.ok((await runSlash("/plan off")).includes("disabled"));
    assert.ok((await runSlash("/rename My New Title")).includes("My New Title"));
    assert.ok(
      notifications.some(
        (n) =>
          n.params?.update?.sessionUpdate === "session_info_update" &&
          n.params.update.title === "My New Title",
      ),
    );

    // Fork via app-server + resume
    const forked = await peer.request("session/fork", { sessionId: "sess-1", cwd: "/tmp" });
    assert.equal(forked.sessionId, "forked-sess-1");
    assert.ok(forked.models.availableModels.length > 0);

    // Delete & logout
    await peer.request("session/delete", { sessionId: "forked-sess-1" });
    await peer.request("logout", {});

    const calls = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(calls.some((c) => c[0] === "computer" && c[1] === "app-server"));
    assert.ok(calls.some((c) => c[0] === "computer" && c[1] === "session" && c[2] === "delete"));
    assert.ok(calls.some((c) => c[0] === "logout"));
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("handles ACP Registry CI sandbox (missing perplexity CLI and DEVNULL stdin)", async () => {
  const emptyHome = mkdtempSync(join(tmpdir(), "pplx-acp-ci-home-"));
  const { peer, stop, getStderr } = startBridge({
    HOME: emptyHome,
    USERPROFILE: emptyHome,
    PERPLEXITY_BIN: "/nonexistent/perplexity-missing",
    PERPLEXITY_ACP_UPSTREAM_CMD: "",
  });
  try {
    const init = await peer.request("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "ACP Registry Validator", version: "1.0.0" },
      clientCapabilities: {
        terminal: true,
        auth: { terminal: true },
        _meta: { "terminal-auth": true },
      },
    });
    assert.equal(init.protocolVersion, 1);
    assert.equal("info" in init, false);
    assert.deepEqual(
      init.authMethods.map((m) => [m.id, m.type]),
      [
        ["perplexity-terminal-login", "terminal"],
        ["perplexity-cli-auth", "agent"],
      ],
    );
    assert.equal(getStderr(), "");

    await assert.rejects(
      () => peer.request("session/new", { cwd: emptyHome, mcpServers: [] }),
      (err) => err.code === -32000 && err.data?.reason === "signInRequired",
    );
    await assert.rejects(
      () => peer.request("authenticate", { methodId: "perplexity-cli-auth" }),
      (err) => err.code === -32000 && err.data?.reason === "signInRequired",
    );
  } finally {
    await stop();
  }

  const devnullResult = await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [BIN_PATH, "--stdio"], {
      env: {
        ...process.env,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        PERPLEXITY_BIN: "/nonexistent/perplexity-missing",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error("DEVNULL stdin check timed out"));
    }, 3000);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  }).finally(() => {
    rmSync(emptyHome, { recursive: true, force: true });
  });

  assert.equal(devnullResult.code, 0, `expected clean exit 0, stderr: ${devnullResult.stderr}`);
  assert.equal(devnullResult.stdout, "");
});

test(
  "live smoke test against real perplexity CLI",
  { skip: process.env.SKIP_LIVE_TESTS === "1" || !existsSync(REAL_PERPLEXITY) },
  async () => {
  let accountStatus = null;
  try {
    accountStatus = JSON.parse(
      execFileSync(REAL_PERPLEXITY, ["--non-interactive", "account", "status", "--json"], {
        encoding: "utf8",
        timeout: 10_000,
      }),
    );
  } catch {
    accountStatus = null;
  }

  const { peer, child, notifications, waitForNotification, stop } = startBridge({
    PERPLEXITY_BIN: REAL_PERPLEXITY,
  });
  try {
    const init = await peer.request("initialize", {
      protocolVersion: 2,
      info: { name: "t3-code", version: "0.0.0" },
      capabilities: { auth: { terminal: {} } },
      clientInfo: { name: "t3-code", version: "0.0.0" },
      clientCapabilities: { auth: { terminal: true } },
    });
    assert.equal(init.protocolVersion, 1);
    assert.equal("info" in init, false);
    assert.equal(init.agentCapabilities.promptCapabilities.image, true);
    assert.ok(init.agentCapabilities.sessionCapabilities.fork);
    assert.ok(init.agentCapabilities.sessionCapabilities.delete);

    if (accountStatus?.signed_in !== true) {
      await assert.rejects(
        () =>
          peer.request("session/new", {
            cwd: "/tmp",
            systemPrompt: "hello",
            mcpServers: [{ name: "t3-code", command: "/bin/echo", args: [], env: [] }],
          }),
        (err) => err.code === -32000 && err.data?.reason === "signInRequired",
      );
      return;
    }

    const cwd = dirname(dirname(__dirname));
    const created = await peer.request(
      "session/new",
      {
        cwd,
        systemPrompt: "hello",
        mcpServers: [{ name: "t3-code", command: "/bin/echo", args: [], env: [] }],
      },
      20_000,
    );
    assert.ok(typeof created.sessionId === "string" && created.sessionId.length > 0);
    assert.ok(
      created.configOptions.some(
        (o) => o.id === "mode" && o.category === "mode" && o.currentValue === "code",
      ),
    );
    assert.ok(created.models.availableModels.some((m) => m.modelId === "default"));
    assert.ok(created.models.availableModels.some((m) => m.modelId.startsWith("pplx_asi_")));

    const cmdUpdate = await waitForNotification(
      (n) =>
        n.method === "session/update" &&
        n.params.update.sessionUpdate === "available_commands_update" &&
        n.params.update.availableCommands.some((c) => c.name === "status"),
      3000,
    );
    const cmds = cmdUpdate.params.update.availableCommands;
    assert.ok(
      cmds.some((c) => c._meta?.["cognition.ai/category"] === "Skills"),
      "expected at least one Perplexity skill tagged for T3 Skills UI",
    );
    for (const builtin of ["status", "usage", "open", "diff", "prs", "devices", "plan", "rename"]) {
      assert.ok(cmds.some((c) => c.name === builtin), `missing builtin /${builtin}`);
    }

    notifications.length = 0;
    const statusRes = await peer.request("session/prompt", {
      sessionId: created.sessionId,
      prompt: [{ type: "text", text: "/status" }],
    });
    assert.equal(statusRes.stopReason, "end_turn");
    const statusText = notifications
      .filter((n) => n.params?.update?.sessionUpdate === "agent_message_chunk")
      .map((n) => n.params.update.content.text)
      .join("");
    assert.ok(statusText.includes(accountStatus.email), `expected email in /status: ${statusText}`);
    assert.equal(statusText.includes("[object Object]"), false, `/status leaked object: ${statusText}`);
    if (accountStatus.capabilities?.plan?.tier) {
      assert.ok(statusText.includes(accountStatus.capabilities.plan.tier));
    }

    const targetModel = created.models.availableModels.find((m) => m.modelId.startsWith("pplx_asi_"));
    assert.ok(targetModel);
    const modelRes = await peer.request("session/set_config_option", {
      sessionId: created.sessionId,
      configId: "model",
      value: targetModel.modelId,
    });
    assert.equal(
      modelRes.configOptions.find((o) => o.id === "model").currentValue,
      targetModel.modelId,
    );

    const modeRes = await peer.request("session/set_config_option", {
      sessionId: created.sessionId,
      configId: "mode",
      value: "plan",
    });
    assert.equal(modeRes.configOptions.find((o) => o.id === "mode").currentValue, "plan");

    await peer.request("session/close", { sessionId: created.sessionId });

    // Also verify T3 Code's probe pattern: session/new with cwd=$HOME + unprompted session/delete.
    const homeProbe = await peer.request(
      "session/new",
      {
        cwd: homedir(),
        mcpServers: [{ name: "t3-code", command: "/bin/echo", args: [], env: [] }],
      },
      20_000,
    );
    assert.ok(typeof homeProbe.sessionId === "string" && homeProbe.sessionId.length > 0);
    const delRes = await peer.request("session/delete", { sessionId: homeProbe.sessionId }, 10_000);
    assert.deepEqual(delRes, {});
  } finally {
    await stop();
  }
  assert.notEqual(child.exitCode, null);
});
