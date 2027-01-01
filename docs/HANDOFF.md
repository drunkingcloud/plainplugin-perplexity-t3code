# 维护交接

2027-01-02 · 本地 399963b 隔离 UI 验收：一次较晚确认遇到 ACP 新会话限制，未进入委派。在新线程立即确认后，Computer 同意，Codex 交付 DRAFT 42，Computer 要求 FINAL 42。一次返工出现超范围 t3_thread_read 审批，拒绝后返回读取失败，Computer 正确判定不合格并停止。两份回执对应一个子线程、两个任务和两次运行。链路通过，内容验收失败。后续改为重附原任务、区分返工轮次并明确不读线程，仅离线覆盖；不可据此宣称实机已通过。不得复用此次授权。

自用分支的安装与回退见 [Codex Beta](CODEX-BETA.md)。node test/t3-host-probe.cjs --beta 验证隔离宿主和工具代发拒绝；--beta-ui 额外短时开放本机界面。真实模型验收须另行授权，不使用已有业务线程。

下一轮先读[界面验收记录](BETA-ACCEPTANCE.md)。440a0f6 仅完成离线回归，先复验返工，再处理延迟确认。另有[只读预览](T3-READ-PREVIEW.md)，与 Beta 共用预览实例，不替换稳定提供方。

最新结论见[阶段十二](PHASE-12-CODEX.md)。70 项离线通过。隔离实验已由真实 Computer 驱动真实 Codex 首轮与返工；没有验证其他提供方或部署产品功能。本次授权已用完，禁止自动运行任何 -live 命令。下一步是生产化评审，不是重复付费试验。

研究分支最新复现：[联合验收](PHASE-8-AUDIT.md)。先 npm.cmd test，再 node test/t3-host-probe.cjs --audit。--audit-live 与 --computer-live 均使用真实账号，不得自动重跑。阶段四至七记录见 [路线图](ROADMAP.md)。研究代码不在部署清单内。

运行基线为 [v2.0.0](https://github.com/drunkingcloud/plainplugin-perplexity-t3code/releases/tag/v2.0.0)。后续接手先看 [项目说明](PROJECT.md)、[最新变更](../CHANGELOG.md) 和 [维护约束](../AGENTS.md)，再核实机器状态。

v2.0.1 已在 Windows 本机部署，未公开发布。跨进程原生恢复、超限预检及同会话上下文检查已通过，详见变更记录。已部署版本 MCP 仍关闭，未启动 Helium；研究结果不等于生产版本支持委派。后续须另行评审工具接入和真实恢复失败时 T3 的历史交接，不得重放用户会话。

## 开始一次维护

研究分支接手先看 [阶段一摘要](PHASE-1-SUMMARY.md)、[阶段二实测](PHASE-2-HOST.md) 和 [阶段三联调](PHASE-3-JOINED.md)。真实 Computer 已通过设备入口读取合成根线程，不等于能委派。仅用临时隔离实例运行宿主试验，禁止部署测试提供方。默认只跑 --joined，不自动重跑 --computer-live。

~~~powershell
git status -sb
git log -3 --oneline
git remote -v
git tag --points-at HEAD
node --version
npm.cmd test
npm.cmd run doctor
~~~

全新检出可以先跑离线测试。doctor 需要已有本机配置，未安装不等于单测失败。若本机存在未提交改动，先辨认来源，禁止清空工作区。不要从旧聊天复制设备 ID、用户名或绝对路径。

## 仓库与上游

origin 是公开主仓库。如持有公开前的旧副本，请重新克隆并逐项迁移必要的改动，不要合并、推送旧历史或使用 --mirror。新克隆不会继承原电脑的 upstream 远端；只有确认该名称不存在时才执行：

~~~powershell
git remote add upstream https://github.com/IchenDEV/perplexity-computer-acp.git
git remote set-url --push upstream DISABLED
git rev-parse HEAD:vendor/ichen
git rev-parse 'ichen-v0.1.0^{tree}'
npm.cmd run upstream
~~~

当前锁定版本下两个树哈希应相同。若标签缺失，先核对 origin 并抓取相应标签。上游升级按 [AGENTS](../AGENTS.md) 在单独分支操作，不直接改 vendor。

## 提交前与交付后

1. 从 [路线图](ROADMAP.md) 选择一个可验证问题，先写失败测试，确认修复后通过。改协议同步 SPEC，改设计追加决策记录。
2. 检查 git diff --check、git diff --stat 和待提交文件。只加入必要文件，不提交运行副本、配置、登录信息、日志或聊天。检查作者邮箱与提交者邮箱，建议采用 GitHub noreply。
3. 实机测试会使用账号用量，只在授权范围内使用隔离项目。test/live.cjs 会创建临时文件并验证重启恢复；不要在用户已有会话中注入测试。
4. 发布运行版本前，确认无活跃任务，按 README 部署并验证版本、模型、回复、恢复、其他提供方未变化。若失败，按 [排障手册](PITFALLS.md) 回滚。
5. 使用干净提交运行 npm.cmd run release。检查 ZIP 含文档、测试和上游许可证；本地打包不等于发布到 GitHub。仅在获授权时推送到 origin，禁止强推和移动已有版本标签。

下一项建议：优先完成真实桌面授权和 Diff 验收。交接时标明已验证范围、未验证项和复现条件，不能把模拟服务结果写成真实界面结果。
