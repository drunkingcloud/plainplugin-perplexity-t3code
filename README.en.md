# plainplugin-perplexity-t3code

**Opt-in Codex Beta:** Check out `feature/v2.1-personal-beta`, run `node install.cjs --beta` and verify with `node doctor.cjs --beta`. This replaces the read-only preview, not the stable provider. Start a new supervised thread and use `/t3-check` before submitting a task. The UI test verified dispatch and one same-thread revision, but the revised answer failed acceptance. The follow-up change has only been tested offline. [Setup and rollback](docs/CODEX-BETA.md) · [Acceptance evidence](docs/BETA-ACCEPTANCE.md) (Chinese).

[简体中文](README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)

Use your signed-in Perplexity Computer account in T3 Code on Windows through the Agent Client Protocol. This independent project is not an official Perplexity or T3 Code product. No separate API key is required. Real prompts consume account usage and may run tools on your device.

Unreleased v2.0.1 checks native text blocks before submission using a local budget of 40,000 Unicode code points with two newlines between blocks. It never truncates or retries prompts. The CLI may apply additional checks.

## Quick start

Install Node.js 22.13 or newer and the official Perplexity CLI. Sign in, connect your device and start T3 Code at least once using its default data directory. Download the named ZIP from [Releases](https://github.com/drunkingcloud/plainplugin-perplexity-t3code/releases/latest), extract it and start at the npm test step in the folder containing package.json. Alternatively, use Git in PowerShell:

~~~powershell
git clone https://github.com/drunkingcloud/plainplugin-perplexity-t3code.git
cd plainplugin-perplexity-t3code
npm.cmd test
# Stop active tasks before changing T3 settings.
npm.cmd run deploy
npm.cmd run doctor
~~~

No npm install is required. Start a new T3 conversation with **Perplexity Computer** and send `/backend` to check the active route. This local command does not test a real model response. To test the model, send a short prompt without private data.

## Choosing a backend

| Capability | Native ACP | Exec |
|---|---|---|
| Models | CLI catalog and model-specific controls | Choose before sending the first prompt |
| History | Validate workspace bindings; require a scoped list match for unbound IDs | Local mapping and text history import |
| Fork | No durable native fork advertised | Explicit exec mode, remote branch created on first turn |
| Permissions | Plan declines mutating permission requests, not an OS sandbox | No Plan mode; interactive requests stop for review |
| Skills | Dynamic commands | Use /skills, then /skill NAME REQUEST on a new conversation |

The default auto route tries native first. Only a local timeout during new session setup can select Exec. Submitted prompts are never retried on a different backend. Set PPLX_T3_BACKEND to native or exec in the provider environment to choose explicitly.

Use trusted workspaces only. Attach up to 10 files totaling 20 MiB per turn. Keep slash commands separate from attachments. External MCP servers are unsupported; T3's optional built-in entry is skipped. Never attach credentials.

## Maintenance

Use `npm.cmd run rollback` to restore the previous provider entry or `npm.cmd run uninstall-provider` to remove registration. Neither command deletes cloud conversations. A source ZIP can be built with `npm.cmd run release` from a clean clone with full history.

See the [Chinese documentation index](README.md), [architecture](docs/ARCHITECTURE.md), [known pitfalls](docs/PITFALLS.md) and [changes](CHANGELOG.md). The vendored [IchenDEV adapter](https://github.com/IchenDEV/perplexity-computer-acp/tree/v0.1.0) retains its [own license](vendor/ichen/LICENSE).
