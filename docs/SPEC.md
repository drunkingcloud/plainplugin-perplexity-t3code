# v2.0 行为规格

## 可选 Codex Beta

仅 --backend=native --t3-beta 新建会话可用。参见 [操作规格](CODEX-BETA.md)。单一 T3 注册、受审宿主、同项目父线程、有效单次确认及受审批子任务缺一不可。拒绝工具代发；封装校验值仅用于格式识别，不是身份认证。模型不得指定工具、线程或权限。结果未知不自动重发。

[只读预览](T3-READ-PREVIEW.md)为显式选装：唯一 T3 ACP 注册、原生新会话、固定查询、只返回计数。拒绝外部 MCP、任意工具、参数和委派；不回退 Exec。

研究验收（不属于已部署规格）：[阶段十二](PHASE-12-CODEX.md)只针对已审查版本、隔离项目和单个固定 Codex 目标。作用域或模型不匹配、非指定运行模式、返回额外内容、结果不明时不得继续返工或自动补发。真实试验必须逐次获得授权。

研究分支扩展（未部署）：[阶段四至九](ROADMAP.md)限定固定测试子端、最小任务说明、一次首轮及一次原线程返工。只接受宿主预定意图；不确定结果不补发；不能把排队当完成，必须按新任务及运行核验第二份结果。

研究附注（非 v2.0 功能）：[第三阶段夹具](PHASE-3-JOINED.md)仅允许单次合成根线程状态查询。归属缺失、运行变化、过期、取消或重复请求均不得交付新结果。

适用于本仓库运行时，不代表官方 CLI 对所有版本的承诺。外部接口参考 [T3 ACP 提供方](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/providers-acp.md) 与 [Computer Exec 事件](https://github.com/perplexityai/perplexity/blob/main/docs/automation/headless-exec.md)。

## 会话契约

| 编号 | 输入 | 必须满足的行为 |
|---|---|---|
| S01 | initialize | 标准输出只写 JSON-RPC。当前桥接返回协议版本 1，不宣称完整 ACP v2 |
| S02 | session/new | auto 优先原生；仅新建阶段本地请求超时可以转 Exec。认证拒绝、恢复失败和已发出的提示不重放 |
| S03 | session/list、load、resume | 列表限定 cwd；未指定目录返回空列表。恢复校验工作区，Exec 使用本地映射，失败不得伪造新会话 |
| S04 | session/set_model、set_config_option | 按会话目录提供模型和推理选项。effort 与 reasoning_effort 兼容；已绑定远端任务的 Exec 不接受变更模型或强度 |
| S05 | session/fork | 仅显式 exec 模式声明能力。已保存的 Exec 父会话可创建新本地 ID，首次提示使用 --fork；不得复用父任务作为子任务 |
| S06 | session/prompt | 文本、受支持图片、嵌入资源和项目内文件链接。每轮最多 10 个附件、合计 20 MiB。附件与斜杠命令需分开发送 |
| S07 | session/cancel、close | 取消只作用于目标会话。Exec 等待确切远端 ID，不使用 last。关闭本地会话不等于删除云端历史 |
| S08 | 授权与模式 | 原生只接收当前会话有效选项；Plan 拦截变更类授权请求。Exec 不支持 Plan，交互时停止并指引用户处理 |
| S09 | mcpServers | 空列表可用；仅含内置 t3-code 时剥离配置；其他非空列表拒绝，不启动服务器或转发凭据 |

## v2.0.1 原生恢复与预检

- S03：load/resume 的本地绑定须通过 UUID、规范化工作区和 code/plan 校验。有绑定不要求列表可见；无绑定仍逐页匹配 ID 与目录（最多 20 页）。官方恢复失败原样返回，不新建、不重放。
- S06：最终 text 块按 Unicode 码点计量，块间计两个换行。超过 40,000 则在本地拒绝，保留首轮前缀，不输出正文。该策略不等于官方计量规范，不覆盖 Exec 或附件内部文本。
- [恢复测试](../test/recovery.test.cjs) 使用临时目录和模拟上游。真实恢复及委派需单独验收。

## 验收方法

- 路由、MCP 与安装行为见 [router.test.cjs](../test/router.test.cjs)。权限与工具事件见 [native.test.cjs](../test/native.test.cjs)，使用模拟服务。
- 附件与技能见 [content.test.cjs](../test/content.test.cjs)。持久化与历史过滤见 [history.test.cjs](../test/history.test.cjs)。事件、取消与用量见 [adapter.test.cjs](../test/adapter.test.cjs)。
- 真实验收须用新对话确认模型、强度、短回复和重启后的上下文。模拟事件、缓存 ready、初始化成功均不能替代真实验收。未覆盖的桌面行为见 [路线图](ROADMAP.md)。
