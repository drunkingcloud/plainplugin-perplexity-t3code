# T3 工具接入研究：只读原型

2027-01-01，Windows，T3 v0.1.19-nightly.20261230.7019，官方 CLI 2026.12.31.1798738778+abc4ed4，基线 eb596fb。仅研究，未修改安装或开放 MCP。不能把 CLI 读线程称为获得了父会话的原生工具权限。

## 证据

| 试验 | 结果 | 不能据此推出 |
|---|---|---|
| 独立运行测试 stdio 服务 | 收到 initialize、tools/list、tools/call，返回动态校验码 | 官方 CLI 会启动它 |
| 直连官方 ACP，两个独立进程分别传单个 stdio 配置及空列表 | initialize 未声明 mcpCapabilities；既有 Windows 只读唤醒机制下两者 session/new 都成功。不唤醒时曾超时 | 成功创建会话等于工具可用 |
| 只传合成 MCP 服务并发送一次短请求 | 未记录服务启动、发现或调用，校验失败；没有把回复文字当作证据 | 其他 CLI 版本或所有传输均不支持 |
| 独立运行只读入口 | 读取隔离线程状态与合成校验码；同一目录第二次调用拒绝 | 具备生产级防重能力 |
| Computer 通过设备命令调用固定入口 | 受控试验及整理后的脚本均取回未写入提示的 20 位随机值；每次仅一个工具事件 | 已实现原生委派、权限隔离或跨进程幂等 |

仓库 router.cjs 会跳过 t3-code，固定上游 vendor/ichen/src/session-enhancer.mjs 的 sanitizeSessionParams 也会清空列表。直连试验绕开两处过滤，仅测试自建服务，未传入真实 T3 连接参数。未修改 vendor、官方 CLI、T3 安装包或已部署适配器。

## 可复核依据

- [ACP 会话协议](https://agentclientprotocol.com/protocol/session-setup)：配置随会话建立传入，仍需独立证明工具可调用。
- [IchenDEV](https://github.com/IchenDEV/perplexity-computer-acp) 和 [main 源码](https://raw.githubusercontent.com/IchenDEV/perplexity-computer-acp/main/src/session-enhancer.mjs)：MIT；复用现有 JSON-RPC 与进程管理，不升级固定依赖。其 README 的拒绝描述不能替代当前版本的实测。
- [yaoshenwang/perplexity-acp](https://github.com/yaoshenwang/perplexity-acp/tree/main)：MIT，文档同样说明忽略客户端 stdio 配置，迁移无法直接解决问题。
- [T3 编排规范](https://github.com/pingdotgg/t3code/blob/4914cdd98f3d15ab2ddef34f0af70d3d68a2d8e5/docs/orchestration-v2/orchestrator-mcp-server.md) 及 [工具源码](https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/mcp/toolkits/orchestrator/tools.ts)：delegate_task 对外部客户端隐藏；task_status 读取会标记交付，不是无副作用的轮询；向已结束子线程发送消息会开始新任务，须保存新 taskId。
- 本机 server.asar/apps/server/dist：adapter-d2445aa3-4HEmW1bW.mjs 10:1533、10:2207 组装服务；thread-03cdf3b1-DSAfIJH6.mjs 的 cli.thread.readLatestMessages 调用 t3_thread_read；startup261-CnfSr2Ct.mjs 1124:35457 的 delegateTask 检查活跃父运行、提供方归属与项目，按 clientRequestId 生成命令标识。1127:46093、46453、51476 分别为委派、状态、发消息的描述。

## 复现与限制

1. npm.cmd test 只跑离线测试。node test/mcp-probe.cjs --probe 会连真实 CLI 并尝试创建空会话；--live 另发一条消耗账户用量的短提示。退出码 2 表示未取得工具证明，不自动重试。
2. 仅在授权的新建空白测试项目中，使用 T3 CLI 和 perplexityComputer 建立一个仅含 /backend 的已完成顶层线程，标题为 ACP-PROOF- 加 20 个随机小写十六进制字符。不要使用业务线程。
3. node test/t3-read-live.cjs --live PROJECT_ID THREAD_ID 会先在独立临时目录验证测试对象，再发送一条真实 Computer 提示。每个临时目录独立限制一次读取。预期 verified=true、calls=1。CLI 只请求 thread show --messages 0 --json，过滤响应后只输出完成状态和随机值。T3 内部读取仍可能接触最新活动，故仅用合成数据。
4. 两种试验均可能留下独立测试会话。脚本不删除云端记录。仅使用可信的本机 Node、T3 及官方客户端。临时文件与测试代码同属当前用户，设备执行能力可超出此入口；这不是安全沙箱，禁止把它部署为通用工具或用于写操作。

## 下一步决策

保留现有默认拒绝策略。优先研究由 T3 官方支持、绑定活跃父运行的工具通道。无法确认来源时拒绝，不执行调用方传入的程序、地址或参数；不复制、提取或输出会话认证信息。CLI 独立线程不能冒充父子关系。

先用模拟端核对允许列表、只读投影、撤销和错误路径。委派前持久化逻辑请求 ID、父运行与目标；同一受支持的提供方会话内复用 clientRequestId。跨会话或结果未知时只对账，不重发。返工沿用子线程但使用新请求 ID 与新任务 ID。优先提供任务目标、验收标准和可访问的证据引用，不注入完整命令记录；缺少证据访问时停止而不是静默删除。

当前没有向真实 Helium 或 Codex 委派。真实写操作与发布须另行确认。
