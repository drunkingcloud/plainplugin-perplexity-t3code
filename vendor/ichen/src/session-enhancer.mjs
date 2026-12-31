import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MIME_EXTENSIONS = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

const MUTATING_TOOL_KINDS = new Set(["edit", "delete", "move", "execute"]);

export const BUILTIN_SLASH_COMMANDS = [
  { name: "status", description: "Show Perplexity account, device, and session status." },
  { name: "usage", description: "Show account and session credit usage." },
  { name: "open", description: "Print the Perplexity web link for this session." },
  { name: "diff", description: "Show changes recorded in this session." },
  { name: "prs", description: "List pull requests linked to this session." },
  { name: "devices", description: "List connected Perplexity devices." },
  { name: "plan", description: "Toggle or set Plan mode (read-only).", input: { hint: "on|off" } },
  { name: "rename", description: "Rename this Perplexity session.", input: { hint: "<new title>" } },
];

export const MODE_OPTIONS = [
  {
    value: "code",
    name: "Default",
    description: "Full coding, file edits, and command execution",
  },
  {
    value: "plan",
    name: "Plan",
    description: "Read-only investigation and planning; blocks mutating actions",
  },
];

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function resolveSafeUpstreamCwd(cwd) {
  if (typeof cwd !== "string" || !cwd.trim()) {
    return cwd;
  }
  const resolved = resolve(cwd);
  const home = resolve(homedir());
  const root = parse(resolved).root;
  if (resolved === home || resolved === root) {
    const probeDir = join(tmpdir(), "perplexity-computer-acp-workspace");
    mkdirSync(probeDir, { recursive: true, mode: 0o700 });
    return probeDir;
  }
  return cwd;
}

export function sanitizeSessionParams(params = {}) {
  const {
    systemPrompt = undefined,
    additionalDirectories = undefined,
    mcpServers = undefined,
    ...rest
  } = isRecord(params) ? params : {};

  const originalCwd = typeof rest.cwd === "string" ? rest.cwd : undefined;
  const upstreamParams = {
    ...rest,
    ...(rest.cwd !== undefined ? { cwd: resolveSafeUpstreamCwd(rest.cwd) } : {}),
    mcpServers: [],
  };

  return {
    upstreamParams,
    extracted: {
      originalCwd,
      systemPrompt: typeof systemPrompt === "string" && systemPrompt.trim().length > 0 ? systemPrompt : null,
      additionalDirectories: Array.isArray(additionalDirectories)
        ? additionalDirectories.filter((item) => typeof item === "string" && item.trim().length > 0)
        : [],
      mcpServers: Array.isArray(mcpServers) ? mcpServers : [],
    },
  };
}

export function mergeConfigOptions(upstreamOptions, sessionMode = "code") {
  const base = Array.isArray(upstreamOptions) ? upstreamOptions.map((item) => ({ ...item })) : [];
  const hasMode = base.some((opt) => isRecord(opt) && opt.category === "mode");
  if (!hasMode) {
    base.push({
      id: "mode",
      name: "Mode",
      description: "Execution mode for Perplexity Computer",
      category: "mode",
      type: "select",
      currentValue: sessionMode === "plan" ? "plan" : "code",
      options: MODE_OPTIONS.map((opt) => ({ ...opt })),
    });
  }
  return base;
}

export function buildModesState(sessionMode = "code") {
  return {
    currentModeId: sessionMode === "plan" ? "plan" : "code",
    availableModes: MODE_OPTIONS.map((opt) => ({
      id: opt.value,
      name: opt.name,
      description: opt.description,
    })),
  };
}

function flattenOptionChoices(options) {
  if (!Array.isArray(options)) {
    return [];
  }
  const out = [];
  for (const item of options) {
    if (!isRecord(item)) {
      continue;
    }
    if (Array.isArray(item.options)) {
      out.push(...flattenOptionChoices(item.options));
    } else if (typeof item.value === "string") {
      out.push(item);
    }
  }
  return out;
}

export function buildModelsState(catalogModels, upstreamConfigOptions, currentModelOverride = null) {
  const options = Array.isArray(upstreamConfigOptions) ? upstreamConfigOptions : [];
  const modelSelect = options.find((opt) => isRecord(opt) && opt.category === "model" && opt.type === "select");
  const effortSelect = options.find(
    (opt) => isRecord(opt) && (opt.category === "thought_level" || opt.category === "thinking") && opt.type === "select",
  );

  const activeModelId =
    (typeof currentModelOverride === "string" && currentModelOverride.trim()) ||
    (modelSelect && typeof modelSelect.currentValue === "string" && modelSelect.currentValue.trim()) ||
    null;

  const activeEffort =
    effortSelect && typeof effortSelect.currentValue === "string" ? effortSelect.currentValue : null;

  const catalogById = new Map();
  if (Array.isArray(catalogModels)) {
    for (const model of catalogModels) {
      if (isRecord(model) && typeof model.id === "string" && model.id.trim()) {
        catalogById.set(model.id.trim(), model);
      }
    }
  }

  let availableModels = [];

  if (modelSelect) {
    availableModels = flattenOptionChoices(modelSelect.options).map((choice) => {
      const cat = catalogById.get(choice.value);
      const efforts = Array.isArray(cat?.efforts) ? cat.efforts : [];
      const defaultEffort =
        choice.value === activeModelId && activeEffort && efforts.includes(activeEffort)
          ? activeEffort
          : cat?.defaultEffort ?? (efforts[0] ?? null);

      return {
        modelId: choice.value,
        name:
          (typeof choice.name === "string" && choice.name.trim()) ||
          cat?.name ||
          choice.value,
        description:
          typeof choice.description === "string"
            ? choice.description
            : cat?.description ?? null,
        _meta:
          efforts.length > 0
            ? {
                supportsReasoningEffort: true,
                ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
                reasoningEfforts: efforts.map((value) => ({ value, label: value })),
              }
            : {
                supportsReasoningEffort: false,
              },
      };
    });
  } else if (Array.isArray(catalogModels) && catalogModels.length > 0) {
    availableModels = catalogModels.map((model) => {
      const efforts = Array.isArray(model.efforts) ? model.efforts : [];
      const defaultEffort =
        model.id === activeModelId && activeEffort && efforts.includes(activeEffort)
          ? activeEffort
          : model.defaultEffort ?? (efforts[0] ?? null);

      return {
        modelId: model.id,
        name: model.name || model.id,
        description: model.description ?? null,
        _meta:
          efforts.length > 0
            ? {
                supportsReasoningEffort: true,
                ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
                reasoningEfforts: efforts.map((value) => ({ value, label: value })),
              }
            : {
                supportsReasoningEffort: false,
              },
      };
    });
  }

  if (availableModels.length === 0) {
    return null;
  }

  const chosenCurrent =
    (activeModelId && availableModels.some((m) => m.modelId === activeModelId) && activeModelId) ||
    (Array.isArray(catalogModels) && catalogModels.find((m) => m.isDefault)?.id) ||
    availableModels[0].modelId;

  return {
    currentModelId: chosenCurrent,
    availableModels,
  };
}

function imageExtension(mimeType) {
  if (typeof mimeType === "string") {
    const normalized = mimeType.toLowerCase().split(";")[0].trim();
    if (MIME_EXTENSIONS[normalized]) {
      return MIME_EXTENSIONS[normalized];
    }
  }
  return ".png";
}

function parseDataUrl(uri) {
  const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/is.exec(uri);
  if (!match) {
    return null;
  }
  return {
    mimeType: (match[1] || "image/png").trim(),
    data: match[2],
  };
}

function saveImageToFile(attachmentDir, data, mimeType) {
  mkdirSync(attachmentDir, { recursive: true, mode: 0o700 });
  const ext = imageExtension(mimeType);
  const fileName = `image-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
  const filePath = join(attachmentDir, fileName);
  const buffer = Buffer.from(data, "base64");
  writeFileSync(filePath, buffer, { mode: 0o600 });
  return { filePath, fileName };
}

export function preparePromptBlocks({ prompt, sessionState, attachmentDir }) {
  const blocks = Array.isArray(prompt) ? prompt : [];
  const transformed = [];

  for (const block of blocks) {
    if (!isRecord(block)) {
      continue;
    }
    if (block.type === "image") {
      const mimeType = typeof block.mimeType === "string" ? block.mimeType : "image/png";
      let base64Data = typeof block.data === "string" && block.data.length > 0 ? block.data : null;
      let existingPath = null;
      let effectiveMime = mimeType;

      if (!base64Data && typeof block.uri === "string") {
        if (block.uri.startsWith("data:")) {
          const parsed = parseDataUrl(block.uri);
          if (parsed) {
            base64Data = parsed.data;
            effectiveMime = parsed.mimeType;
          }
        } else if (block.uri.startsWith("file://")) {
          existingPath = fileURLToPath(block.uri);
        }
      }

      if (base64Data) {
        const { filePath, fileName } = saveImageToFile(attachmentDir, base64Data, effectiveMime);
        transformed.push({
          type: "resource_link",
          uri: pathToFileURL(filePath).href,
          name: fileName,
          mimeType: effectiveMime,
        });
        transformed.push({
          type: "text",
          text: `[Attached image saved locally at: ${filePath}]`,
        });
      } else if (existingPath) {
        transformed.push({
          type: "resource_link",
          uri: block.uri,
          name: existingPath.split(/[\\/]/).pop() || "image",
          mimeType: effectiveMime,
        });
        transformed.push({
          type: "text",
          text: `[Attached image saved locally at: ${existingPath}]`,
        });
      } else if (typeof block.uri === "string" && block.uri.length > 0) {
        transformed.push({
          type: "text",
          text: `[Attached image URL: ${block.uri}]`,
        });
      }
      continue;
    }
    transformed.push(block);
  }

  const prefixes = [];
  if (sessionState && sessionState.promptCount === 0) {
    if (sessionState.systemPrompt) {
      prefixes.push(sessionState.systemPrompt.trim());
    }
    if (Array.isArray(sessionState.additionalDirectories) && sessionState.additionalDirectories.length > 0) {
      prefixes.push(
        `[Additional workspace directories available on this device:\n${sessionState.additionalDirectories
          .map((dir) => `- ${dir}`)
          .join("\n")}\n]`,
      );
    }
  }

  if (sessionState && sessionState.mode === "plan") {
    prefixes.push(
      "[Plan Mode] Stay strictly read-only. Investigate the codebase and produce a concrete plan without editing files, creating files, deleting files, or running mutating shell commands.",
    );
  }

  if (prefixes.length > 0) {
    return [{ type: "text", text: prefixes.join("\n\n") }, ...transformed];
  }

  return transformed;
}

export function isMutatingToolKind(kind) {
  return typeof kind === "string" && MUTATING_TOOL_KINDS.has(kind);
}

export function selectRejectOptionId(options) {
  if (!Array.isArray(options)) {
    return null;
  }
  const rejectOnce = options.find((opt) => isRecord(opt) && opt.kind === "reject_once" && typeof opt.optionId === "string");
  if (rejectOnce) {
    return rejectOnce.optionId;
  }
  const rejectAlways = options.find(
    (opt) => isRecord(opt) && opt.kind === "reject_always" && typeof opt.optionId === "string",
  );
  if (rejectAlways) {
    return rejectAlways.optionId;
  }
  return null;
}

export function mergeAvailableCommands(upstreamCommands, cliSkills) {
  const skillNames = new Set();
  const skillsByKey = new Map();

  for (const skill of Array.isArray(cliSkills) ? cliSkills : []) {
    if (!isRecord(skill) || typeof skill.name !== "string") {
      continue;
    }
    const name = skill.name.trim();
    if (!name) {
      continue;
    }
    const key = name.toLowerCase();
    skillNames.add(key);
    skillsByKey.set(key, {
      name,
      description: typeof skill.description === "string" ? skill.description.trim() : "",
    });
  }

  const seen = new Set();
  const result = [];

  for (const cmd of Array.isArray(upstreamCommands) ? upstreamCommands : []) {
    if (!isRecord(cmd) || typeof cmd.name !== "string") {
      continue;
    }
    const name = cmd.name.trim();
    if (!name) {
      continue;
    }
    const key = name.toLowerCase();
    const normalizedKey = name.startsWith("$") ? name.slice(1).toLowerCase() : key;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const isSkill =
      skillNames.has(normalizedKey) ||
      name.startsWith("$") ||
      (isRecord(cmd.input) && cmd.input.hint === "what to do");
    const next = { ...cmd, name };
    if (isSkill) {
      next._meta = {
        ...(isRecord(cmd._meta) ? cmd._meta : {}),
        "cognition.ai/category": "Skills",
      };
    }
    result.push(next);
  }

  for (const [key, skill] of skillsByKey.entries()) {
    if (seen.has(key) || seen.has(`$${key}`)) {
      continue;
    }
    seen.add(key);
    result.push({
      name: skill.name,
      description: skill.description || `Perplexity skill: ${skill.name}`,
      input: { hint: "what to do" },
      _meta: { "cognition.ai/category": "Skills" },
    });
  }

  for (const builtin of BUILTIN_SLASH_COMMANDS) {
    const key = builtin.name.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({ ...builtin });
  }

  return result;
}

const LOCAL_COMMAND_NAMES = new Set(BUILTIN_SLASH_COMMANDS.map((cmd) => cmd.name));

export function parseLocalSlashCommand(promptBlocks) {
  if (!Array.isArray(promptBlocks) || promptBlocks.length !== 1) {
    return null;
  }
  const block = promptBlocks[0];
  if (!isRecord(block) || block.type !== "text" || typeof block.text !== "string") {
    return null;
  }
  const text = block.text.trim();
  const match = /^\/([a-z][a-z0-9_-]*)(?:\s+(.*))?$/is.exec(text);
  if (!match) {
    return null;
  }
  const name = match[1].toLowerCase();
  if (!LOCAL_COMMAND_NAMES.has(name)) {
    return null;
  }
  return {
    name,
    args: (match[2] ?? "").trim(),
  };
}
