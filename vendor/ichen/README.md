# perplexity-computer-acp

Zero-dependency ACP v1 adapter for the official Perplexity Computer CLI (`perplexity`), built for compatibility with T3 Code, Zed, JetBrains, and other [Agent Client Protocol (ACP)](https://agentclientprotocol.com) clients.

## Why this exists

The official `perplexity` CLI (`2026.12.27+`) exposes `perplexity computer acp --stdio` and `perplexity computer app-server --stdio`, but connecting `perplexity computer acp --stdio` directly to ACP clients runs into protocol gaps:

- Clients such as T3 Code pass stdio `mcpServers` when no `http` or `acp` MCP transport is advertised, and the native engine rejects non-empty `mcpServers` and `systemPrompt` with JSON-RPC `-32602`.
- Native ACP omits `promptCapabilities.image`, `session/fork`, `session/delete`, `logout`, `additionalDirectories`, Plan mode, `usage_update`, per-model `_meta.reasoningEfforts`, Skills categorization (`_meta["cognition.ai/category"] === "Skills"`), and built-in slash commands.
- Probing with `cwd` set to `$HOME` or `/` is rejected upstream.

`perplexity-computer-acp` wraps the official CLI over strict ACP v1 to resolve these incompatibilities while keeping streaming output, diffs, tool calls, and permission prompts intact.

## Prerequisites

- A Perplexity account with access to Perplexity Computer.
- The official Perplexity CLI (`perplexity`). Running `perplexity-computer-acp --login` installs it automatically if missing, or you can install it directly:
  - macOS / Linux: `curl -fsSL https://releases.perplexity.ai/install.sh | sh`
  - Windows (PowerShell): `irm https://releases.perplexity.ai/install.ps1 | iex`

## Installation

### From the ACP Registry

Once listed in the official [ACP Registry](https://github.com/agentclientprotocol/registry), install **Perplexity Computer** directly from your editor or ACP client (T3 Code, Zed, JetBrains).

### Prebuilt binaries

Download the archive for your platform from [GitHub Releases](https://github.com/IchenDEV/perplexity-computer-acp/releases):

- `darwin-aarch64` (macOS Apple Silicon)
- `darwin-x86_64` (macOS Intel)
- `linux-aarch64` (Linux ARM64)
- `linux-x86_64` (Linux x64)
- `windows-x86_64` (Windows x64)

Extract the executable onto your `PATH` and run it with `--stdio`.

### From source

Requires Node.js >= 20 (zero runtime dependencies):

```sh
git clone https://github.com/IchenDEV/perplexity-computer-acp.git
cd perplexity-computer-acp
node ./bin/perplexity-computer-acp.mjs --stdio
```

## Client configuration

### T3 Code

```json
"acpRegistry_perplexity": {
  "driver": "acpRegistry",
  "displayName": "Perplexity Computer",
  "enabled": true,
  "usageAccess": "allowed",
  "config": {
    "source": "local",
    "commandPath": "perplexity-computer-acp",
    "commandArgs": ["--stdio"]
  }
}
```

### Zed

```json
{
  "agent_servers": {
    "Perplexity Computer": {
      "command": "perplexity-computer-acp",
      "args": ["--stdio"]
    }
  }
}
```

## Authentication

Sign in via your ACP client (**Sign in in terminal**) or directly in a terminal:

```sh
perplexity-computer-acp --login
```

If `perplexity` is not yet installed, `--login` runs the official installer, signs in via `perplexity login`, and connects the current machine via `perplexity device connect`.

## Built-in slash commands

- `/status` — Show account, device, mode, and session web link.
- `/usage` — Show account and session credit usage (also emits `usage_update`).
- `/open` — Print the Perplexity web URL for this session.
- `/diff` — Show changes recorded in this session.
- `/prs` — List pull requests linked to this session.
- `/devices` — List connected Perplexity devices.
- `/plan [on|off]` — Toggle Plan mode (read-only; auto-declines mutating permission requests).
- `/rename <title>` — Rename the Perplexity session and emit `session_info_update`.

## Environment variables

- `PERPLEXITY_BIN` — Override path to the `perplexity` binary (defaults to `~/.local/bin/perplexity` on macOS/Linux or `%LOCALAPPDATA%\perplexity\cli\current\perplexity.exe` on Windows, falling back to `PATH`).
- `PERPLEXITY_ACP_DEBUG=1` — Emit JSON-RPC debug logs to `stderr`.
- `PERPLEXITY_ACP_UPSTREAM_CMD` — Override upstream ACP command (used for testing).

## Development

```sh
npm test
```

## License

[MIT](LICENSE)
