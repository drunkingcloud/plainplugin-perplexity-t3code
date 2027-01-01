# 第十一阶段｜Codex 目标与权限预检

68 项离线测试通过。--catalog 仅在隔离 T3 调用 orchestrator_capabilities，未提交模型任务。8 秒刷新曾超时，单独将目录刷新等待上限调整为 40 秒。实测 unique、driver、child、cross、model 均为真，目标 codex / gpt-6-luna。runtimeModes 未返回，不能仅凭缺失推定允许。

审查本机 server.asar：startup261-CnfSr2Ct.mjs 在没有提供方模式列表时省略该字段；startup230-cAPaK2Hz.mjs 的 resolveRuntimeMode 在列表缺失时保留显式模式；CodexAdapter-f29a93b5-Cd51guM4.mjs 的 codexRuntimeModeTurnDefaults 将 approval-required 映射为 untrusted、人工审批和 readOnly 默认策略。test/codex-lab.cjs 固定三个已检查模块的文件摘要。实测 omitted=true、pinned=true、allowed=true。显式不支持仍拒绝。版本变更须重新审查，摘要不等于对整个安装包的认证。

不能据此宣称运行时绝对隔离。下一阶段只用空项目、显式 approval-required、不批准额外操作、不切换模型，核对实际子线程元数据。
