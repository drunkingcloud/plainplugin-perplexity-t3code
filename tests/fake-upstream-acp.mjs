#!/usr/bin/env node
import { createInterface } from "node:readline";

const signedOut = process.env.FAKE_SIGNED_OUT === "1";

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

let sessionSeq = 0;
let nextPermId = 1;
const pendingPermissions = new Map();
const sessions = new Map();

function makeConfigOptions(model = "best", effort = "medium") {
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: model,
      options: [
        { value: "best", name: "Best" },
        { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        { value: "sonar-fast", name: "Sonar Fast" },
      ],
    },
    {
      id: "effort",
      name: "Effort",
      category: "thought_level",
      type: "select",
      currentValue: effort,
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    },
  ];
}

function sendPermissionRequest(sessionId, toolCall, options) {
  const id = `perm-${nextPermId++}`;
  return new Promise((resolve) => {
    pendingPermissions.set(id, resolve);
    send({
      jsonrpc: "2.0",
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        title: toolCall.title,
        toolCall,
        options,
      },
    });
  });
}

async function handleRequest(msg) {
  const { id, method, params = {} } = msg;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: 1,
        agentInfo: {
          name: "perplexity",
          title: "Perplexity Computer",
          version: "2026.12.27.fake",
        },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: false, audio: false, embeddedContext: true },
          sessionCapabilities: { list: {}, resume: {}, close: {} },
        },
        authMethods: [
          {
            id: "perplexity-terminal-login",
            name: "Sign in in terminal",
            type: "terminal",
            args: ["--login"],
          },
        ],
      },
    });
    return;
  }

  if (method === "session/new" || method === "session/load" || method === "session/resume") {
    if (params.systemPrompt !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "systemPrompt is not supported", data: { reason: "invalidParams" } },
      });
      return;
    }
    if (params.additionalDirectories !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32602,
          message: "additionalDirectories is not supported",
          data: { reason: "invalidParams" },
        },
      });
      return;
    }
    if (Array.isArray(params.mcpServers) && params.mcpServers.length > 0) {
      send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32602,
          message: "MCP servers are not supported; no mcp capability was advertised",
          data: { reason: "invalidParams" },
        },
      });
      return;
    }
    if (signedOut) {
      send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: "this device is not signed in",
          data: { reason: "signInRequired", recovery: "signIn" },
        },
      });
      return;
    }
    const sessionId =
      method === "session/new"
        ? `sess-${++sessionSeq}`
        : params.sessionId || `sess-${++sessionSeq}`;
    const state = sessions.get(sessionId) ?? { model: "best", effort: "medium" };
    sessions.set(sessionId, state);

    send({
      jsonrpc: "2.0",
      id,
      result: {
        sessionId,
        configOptions: makeConfigOptions(state.model, state.effort),
      },
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: [
            { name: "research-web", description: "Search and synthesize the web" },
            { name: "help", description: "Upstream help command" },
          ],
        },
      },
    });
    return;
  }

  if (method === "session/list") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        sessions: [...sessions.keys()].map((sessionId) => ({
          sessionId,
          cwd: "/tmp",
          title: `Session ${sessionId}`,
        })),
      },
    });
    return;
  }

  if (method === "session/close") {
    sessions.delete(params.sessionId);
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "session/set_config_option") {
    const state = sessions.get(params.sessionId) ?? { model: "best", effort: "medium" };
    if (params.configId === "model") {
      state.model = params.value;
    } else if (params.configId === "effort") {
      state.effort = params.value;
    }
    sessions.set(params.sessionId, state);
    send({
      jsonrpc: "2.0",
      id,
      result: { configOptions: makeConfigOptions(state.model, state.effort) },
    });
    return;
  }

  if (method === "session/prompt") {
    const { sessionId, prompt = [] } = params;
    const textJoined = prompt
      .map((b) => (b.type === "text" ? b.text : `[${b.type}:${b.uri ?? ""}]`))
      .join(" | ");

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Thinking about request..." },
        },
      },
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "plan",
          entries: [{ content: "Inspect files", status: "in_progress", priority: "high" }],
        },
      },
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc-1",
          title: "Edit file",
          kind: "edit",
          status: "pending",
        },
      },
    });

    if (textJoined.includes("TRIGGER_PERM")) {
      const outcome = await sendPermissionRequest(
        sessionId,
        { toolCallId: "tc-perm", title: "Modify README.md", kind: "edit", status: "pending" },
        [
          { optionId: "allow_1", name: "Allow once", kind: "allow_once" },
          { optionId: "deny_1", name: "Deny", kind: "reject_once" },
        ],
      );
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `PERM_RESULT=${JSON.stringify(outcome.outcome)}; ` },
          },
        },
      });
    }

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "tc-1",
          status: "completed",
          content: [{ type: "diff", path: "README.md", oldText: "old", newText: "new" }],
        },
      },
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `ECHO:${textJoined}` },
        },
      },
    });

    send({
      jsonrpc: "2.0",
      id,
      result: { stopReason: "end_turn" },
    });
    return;
  }

  send({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unknown method: ${method}` },
  });
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) {
    return;
  }
  const msg = JSON.parse(trimmed);
  if (typeof msg.method === "string" && msg.id !== undefined && msg.id !== null) {
    void handleRequest(msg);
  } else if (msg.id !== undefined && pendingPermissions.has(msg.id)) {
    const resolve = pendingPermissions.get(msg.id);
    pendingPermissions.delete(msg.id);
    resolve(msg.result ?? { outcome: { outcome: "cancelled" } });
  }
});
rl.on("close", () => process.exit(0));
