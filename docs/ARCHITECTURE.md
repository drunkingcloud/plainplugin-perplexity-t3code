# 系统架构

可选 Beta：router.cjs 从 T3 文本块识别协作指令，beta.cjs 持有会话内的待确认状态。beta-host.cjs 核对进程、父线程和运行身份，codex-policy.cjs 固定受审版本与能力，t3-preview.cjs 封装 MCP 连接。ledger.cjs 发送前独占登记摘要，成功后只存回执标识。native.cjs 捕获 Computer 文字决策，拒绝协作期间的 ACP 权限请求。测试模块不随插件安装。

只读预览由 router.cjs 拦截 /t3-status，t3-preview.cjs 使用 T3 侧 ACP peer；native.cjs 仍收到空 MCP 列表。独立提供方拥有单独安装目录和实例 ID。

研究链路（不部署）：[阶段十二](PHASE-12-CODEX.md)通过 drive.cjs 让外层独立 Computer 会话返回受限动作；T3 内的测试提供方使用 codex-lab.cjs 校验目录与模式，由 codex-flow.cjs 调用受限编排操作。模型不掌握 T3 连接或通用工具参数。测试宿主依赖同用户可信假设。

测试分支：supervision.cjs 固定编排顺序。brief.cjs 组装受限任务说明；decision.cjs 核对模拟意图；ledger.cjs 在发送前独占登记，持久化最小回执。joined-lab.cjs 的 audit 在隔离 T3 停止后转交已验证的合成结果。参见[阶段九](PHASE-9-DECISION.md)。

独立研究夹具（不部署）：[第三阶段](PHASE-3-JOINED.md)由 test/t3-host-probe.cjs 启动隔离实例，joined-lab.cjs 协调 CLI 与 MCP 核验，joined-scope.cjs 管理单次授权，read-once.cjs 是设备侧固定入口。无生产模块依赖此夹具。

T3 启动本地 Node 进程，桥接器对外呈现一个 ACP 提供方。路由按会话绑定，而不是在每条消息到来时重新选择后端。

~~~mermaid
flowchart TD
  T[T3 Code] <-->|JSON-RPC stdio| B[bridge.cjs]
  B --> R[router.cjs]
  R --> N[native.cjs]
  R --> E[exec.cjs]
  N --> I[vendor/ichen]
  I --> P[prompt-budget.cjs]
  P --> A[computer acp]
  E --> C[content.cjs]
  E --> U[turn.cjs]
  U --> X[computer exec]
  X --> V[events.cjs]
  V --> B
  N --> S[store.cjs]
  E --> S
~~~

## 一轮请求的生命周期

1. [bridge.cjs](../bridge.cjs) 建立标准输入输出通道，读取命令行或环境变量。命令行优先；默认 auto。
2. [router.cjs](../router.cjs) 处理能力声明、工作区列表、模式限制和本地命令。打开会话后，内存表将 ID 绑定到原生实例或 Exec 路径。
3. [native.cjs](../native.cjs) 为每个原生会话隔离一个上游实例。激活前先排队通知、拒绝授权。Windows 长等待时补发一次只读列表查询，不重复业务请求。
4. [exec.cjs](../exec.cjs) 选择模型并恢复映射。[content.cjs](../content.cjs) 校验附件、解析技能；[turn.cjs](../turn.cjs) 管理子进程与取消；[events.cjs](../events.cjs) 将流式内容转换为更新。
5. 官方 CLI 返回的远端任务 ID 与本地 ACP ID 可能不同。仅凭标题、最后一条会话或临时线程号不能恢复或停止任务。

原生 upstreamFactory 在 Ichen 组装完成后对 session/prompt 执行 [预算预检](../prompt-budget.cjs)，其他 RPC 直接转发。仅本地预检拒绝时还原 Ichen 已消费的首轮状态；不回滚官方已收到的请求。更新上游时须复测 sessions、promptCount、systemPrompt 和 additionalDirectories 的生命周期。

## 数据与信任边界

| 位置 | 内容与生命周期 |
|---|---|
| 内存 | 正在打开的实例、通知队列、取消句柄；进程退出后丢失 |
| %LOCALAPPDATA% 下的 perplexity-t3code | sessions 保存 Exec 映射，native 保存目录与模式；另有模型缓存和超时冷却标记 |
| 系统临时目录 | Exec 附件副本用完清理；异常终止可能留下残留。原生附件目录由上游管理 |
| 用户目录下 .t3 | userdata 存放配置与备份，tools 存放版本化运行副本。均不属于仓库 |
| 官方服务 | 登录、对话、工具执行与用量。导入历史会读取远端内容，不代表把聊天归档到 Git |

## 安装与发布

[install.cjs](../install.cjs) 复制运行白名单和上游运行文件，写入回滚指针，备份设置并核对原文件未变化后再切换入口。[doctor.cjs](../doctor.cjs) 比对安装内容。[release.cjs](../release.cjs) 独立从干净 Git HEAD 导出源码白名单，不打包运行目录。两份清单用途不同，新增模块时需同时验证。
