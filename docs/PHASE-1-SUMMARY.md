# Perplexity × T3 Code v2.1｜第一阶段研究摘要

2027-01-01 · Windows · 研究提交 c44b554 · 稳定运行版 v2.0.1

**结论：Computer 能通过本机 T3 CLI 读取指定测试线程，但尚不能以原生父任务身份委派。** 保留现有 MCP 默认关闭策略，优先复用 T3 的授权、任务和历史接口，不另建调度系统。

## 三项决定性证据

| 问题 | 实测结果 | 判断 |
|---|---|---|
| 官方 ACP 能直接加载工具吗？ | 空配置与测试配置都能新建会话，但未记录测试服务启动、工具发现或调用。服务单独运行通过。 | 本版本未打通；接受配置不等于工具可用。 |
| Computer 真能读取 T3 吗？ | 两次独立实验都返回提示词中没有的 20 位随机校验值，每次仅一个工具事件。 | 隔离只读路径成立，不是安全沙箱。 |
| 能否安全重试委派？ | 同一测试目录第二次调用被拒。T3 的请求标识只在规定作用域内支持去重。 | 尚未证明跨会话只执行一次。 |

## 为什么不能直接开放委派

[T3 工具定义](https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/mcp/toolkits/orchestrator/tools.ts) 对外部客户端隐藏 delegate_task，且读取 task_status 可能标记结果已交付。[编排规范](https://github.com/pingdotgg/t3code/blob/4914cdd98f3d15ab2ddef34f0af70d3d68a2d8e5/docs/orchestration-v2/orchestrator-mcp-server.md) 要求校验会话归属和权限。普通 CLI 新建的独立对话不能当作真实子任务。

## 下一阶段的验收门槛

1. 由可信宿主限定项目、父运行和子线程。超时、撤销、跨项目或身份不符时拒绝读取。
2. 默认只返回状态和必要计数，不转发完整日志或历史。已提交但结果未知时先核对，禁止自动重发。
3. 确认正式授权路径后，再以真实子任务 ID、目标模型和单次执行记录验收委派。

**阶段边界**：43/43 项离线测试通过。未启动 Helium 或 Codex，未改动稳定版、未发布。详细证据见仓库 docs/RESEARCH-MCP.md。
