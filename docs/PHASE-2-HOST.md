# v2.1 第二阶段｜T3 托管通道与只读边界

2027-01-01 · Windows · T3 v0.1.19-nightly.20261230.7019 · 仅限研究分支

**决定：优先让 T3 管理连接。** 当前 T3 能在与本机 ACP 提供方的同一条标准输入输出通道内，提供工具发现与调用。测试没有把 T3 的连接配置传给 Computer，也没有执行外部 MCP 程序。这里的提供方是受控测试程序，不能把结果等同于 Computer 自己获得了工具。

## 验证方法

1. 在仓库执行 npm.cmd test。当前 48 项通过；CI 不会运行下面的实机脚本。
2. Windows 安装 T3 Nightly 后执行 node test/t3-host-probe.cjs --lab。脚本只启动临时 T3 服务，绑定 127.0.0.1，使用独立数据目录、空项目和模拟提供方。测试结束关闭临时进程并清理本次目录。不调用真实模型。
3. 观察工具数量、是否发现委派、查询计数、随机标题是否匹配和断开后错误。禁止用日常 T3 的真实项目或连接参数替代实验环境。

## 实机证据

| 检查 | 结果 |
|---|---|
| 提供方声明 mcpCapabilities.acp 后 | T3 提供 type=acp、name 与 serverId 均为 t3-code 的注册项。拒绝多个、混合、额外字段或命令式注册。仅核对形状不构成来源认证。 |
| mcp/connect → initialize → tools/list | 返回 6 个工具，包含 delegate_task。未调用任何委派或任务变更工具。 |
| 直接查找 t3_thread_list | 初始目录不含该工具。按需调用 tool_search，再通过 tool_call 固定调用 t3_thread_list，limit=1。 |
| 防止误判 | 只返回一个合成线程，随机标题与独立测试宿主生成值完全匹配。 |
| mcp/disconnect 后再查询旧连接 | 返回 -32603 且错误指向不可用连接。仅证明旧连接被拒绝，不证明所有权限均已撤销。 |

本机 server.asar/apps/server/dist/AcpSessionRuntime-25cbe6a6-DwFc0DUh.mjs 的 sessionMcpServers（2444:34046 附近）在支持条件满足时选择 ACP；adapter-d2445aa3-4HEmW1bW.mjs 的 mcpOverAcpBridge 管理连接及转发。当前 [ACP 草案](https://agentclientprotocol.com/rfds/mcp-over-acp) 为无连接请求，不能直接套用本机的有状态实现。后续须按版本和能力选择，不支持时关闭，不能降级为执行传入的命令。

## 离线原型，不是生产权限层

- test/intent-prototype.cjs：模拟宿主固定项目、父线程、父运行、子线程，在读前读后核对所有字段与有效状态。只允许返回枚举状态，过滤 51,653 字符合成输出和消息正文。模拟期间撤权或归属变化即拒绝。原型使用合成 UUID，不是实际 T3 ID 编解码器。
- 两个独立 Node 进程用同一逻辑 ID 竞争独占创建，恰好一个 admit，一个 reconcile。模拟未写回完成结果就重启，仍为 reconcile。标记只能抑制同目录同 ID 的重复尝试，不证明远端执行过一次；不能替代 T3 的 clientRequestId 和持久化任务记录。
- 仅测试宿主可信。没有向模型提供任意工具名、工具参数、连接标识或委派权限。不能仅凭工具名或来自模型的请求自授权限。

## 下一道门槛

把固定的状态查询能力挂到可撤销、由宿主授予的单次请求上。先在隔离实例验证请求与活跃父运行的绑定、取消后的拒绝和结果最小化，再评估 Computer 端接入。禁止自动把独立 CLI 线程降格当作子任务，禁止使用会改变结果交付状态的查询做无条件轮询。真实委派、安装与发布仍需单独确认。
