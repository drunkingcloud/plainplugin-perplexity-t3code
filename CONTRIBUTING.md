# 贡献指南 · Contributing

欢迎提交中文或英文的建议、测试和补丁。安全问题请先看 [SECURITY.md](SECURITY.md)，不要在普通 Issue 或 PR 中披露细节。

## 从问题到补丁

1. 搜索已有 Issue。报告缺陷时提供版本、后端、最小复现和预期结果；涉及新依赖、协议变化或权限边界的设计先讨论。
2. 从最新 main 建立独立分支，例如 `fix/session-restore`。有权限时可使用 Fork。一个 PR 只解决一个问题，不提交个人配置或无关格式变更。
3. Windows 环境需要 Git、Node.js 22.13+。不需要 npm install。先在 test 下加入能复现问题的 *.test.cjs 用例，再修复。
4. 运行下面的离线检查。提交后在干净且有完整历史的本地克隆中运行 `npm.cmd run release`，核对 dist 中的源码包。不要提交 dist。

~~~powershell
npm.cmd test
git diff --check
git diff --cached --check
git status -sb
~~~

## 评审标准

- 沿用 CommonJS 和现有格式。标准输出仅供 JSON-RPC；不得记录聊天、密钥或原始授权参数。不自动批准、不降级 Plan、不跨后端重发任务。
- 保持 vendor/ichen 原样。升级上游须独立评审，遵循 [AGENTS.md](AGENTS.md)。新增运行模块需检查安装、诊断和打包清单。
- 修改行为时更新 [规格](docs/SPEC.md)、测试和 [变更记录](CHANGELOG.md)。修改架构或取舍时同步相关文档。PR 写清验证结果、未测范围和回滚办法。
- test/live.cjs 和发出真实提示的探测不属于 CI。它们会使用真实账号、产生用量或写临时文件。仅在本人授权的隔离项目中执行。
- 可以使用 AI 辅助，但提交者负责审阅、验证、许可和隐私。提交前检查 Git 作者邮箱。提交即表示你有权按 [MIT](LICENSE) 提供该贡献；维护者不保证合并或回复时间。

## English checklist

Use a focused branch from main, add a regression test and run `npm.cmd test` on Windows. Keep vendor files untouched. Describe behavior, tests, limitations and rollback in your PR. Never include account data, real transcripts or credentials. Live tests require explicit permission. Contributions must be yours to license under MIT. Report security concerns privately using the [security policy](SECURITY.md).
