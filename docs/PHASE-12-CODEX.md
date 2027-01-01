# Perplexity × T3 Code v2.1｜真实跨提供方委派验收

2027-01-01 · Windows · research/v2.1-t3-tools · 研究结论，不是发布说明

**结论：受控路线可行。** 在隔离 T3 实例中，真实 Computer 作出两次受限决策，测试宿主通过 T3 内置工具调度真实 Codex，完成一次初始任务和一次同线程返工。无需向 Computer 提供通用 MCP 写接口。此功能尚未安装到日常 T3。

## 真实验收记录

| 环节 | 实际观察 |
|---|---|
| 前置演练 | 阶段十：2 条 Computer 提示，固定 workerLab 子端。阶段十一：查验 Codex 目录和已审查的 T3 权限实现，未启动模型任务。 |
| 初次委派 | 阶段十二：Computer 按指定格式返回 DELEGATE 和本轮编号。宿主确认父运行并登记，调用一次 delegate_task，目标 codex / gpt-6-luna，显式 approval-required。 |
| 结果检查 | Codex 计算 17 + 25，返回 DRAFT 42。宿主通过列表检查提供方、模型和权限，完成后按任务标识领取结果，核对身份、完成状态、无待处理子运行和精确文本。 |
| 返工 | Computer 收到通过校验的草稿，按算术与格式条件返回 REVISE 和独立编号。宿主向原子线程调用一次 t3_thread_send，delivery=started。新任务和新运行返回 FINAL 42，最终验收由宿主完成。 |
| 计数 | 本次授权累计 4 条 Computer 提示、1 次 Codex 初始任务、1 次 Codex 返工。两次真实 Codex 阶段决策均 end_turn、工具事件 0、匹配成功。pendingCount=2 是两份保留的发送标记，receiptCount=2，两者均有回执，不是两个未完成任务。 |
| 收尾 | verified=true、sameThread=true、distinctRuns=true、narrow=true、closed=true，断开后旧连接拒绝。进程退出码 0；未重发真实请求。 |

## 证据与边界

- 70 项离线测试通过。test/t3-host-probe.cjs 管理隔离服务；drive.cjs 核验父作用域与 Computer 回复；codex-lab.cjs 核验目标；codex-flow.cjs 发起和检查两轮；ledger.cjs 抑制同一逻辑请求的重复发送。日常回归只用 npm.cmd test、--drive 和 --audit。所有 -live 模式需重新授权，不能重用本次额度。
- 这是按固定目标、固定格式和合成任务进行的验收。Computer 没有直接调用 T3 MCP，也没有自主选择提供方。最终答案由宿主核验，未另发第五条提示。没有启动 Antigravity 或 Helium，没有验证真实代码修改或多子任务并发。
- 文件通信不是安全沙箱。已核对 T3 权限映射及线程模式，不等于独立审计 Codex 内部所有操作。单次发送与本地防重不是跨机器、跨新实验或崩溃后的远端恰好一次保证。未保存私人日志、真实会话标识或账户资料。
- 产品化前须解决生产宿主认证、持久化恢复与对账、真实取消和权限交互、并发写入及多版本兼容。保持 v2.0.1 部署和主分支不变，不推送、不发布。
