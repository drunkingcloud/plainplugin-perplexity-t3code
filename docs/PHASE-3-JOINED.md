# v2.1 第三阶段｜Computer 触发 T3 只读查询

2027-01-01，Windows，独立 T3 Nightly 实例，测试提供方 readLab。研究代码仅在 test/，未接入已安装的适配器。

## 实测结论

Computer 能通过设备上的固定入口触发测试提供方读取 T3 托管的合成线程。它没有直接连接 MCP，也没有获得通用 T3 工具接口。读取的是测试提供方自己的活跃根线程，不是 Helium 或 Codex 子任务。

| 检查 | 证据与边界 |
|---|---|
| npm.cmd test | 53 项通过。含数据源不一致、归属变化、过期、并发、取消和最小输出。第二次宿主读取期间注入 AbortSignal，未写出 answer。非桌面实测。 |
| node test/t3-host-probe.cjs --joined | 本地 Node 代替 Computer，matched=true、replayDenied=true。第二次执行入口拒绝，宿主总共读取两次：初始授权一次、请求到达后复核一次。 |
| node test/t3-host-probe.cjs --computer-live | 仅按授权手动执行，会消耗真实用量。一次新会话提示；ended=true、matched=true、calls=1。宿主 reads=2、closed=true，随机标题匹配。没有重发提示。 |

## 为什么不能只靠列表

首次联调返回 outside-active-lab。t3_thread_list 有 threadId、title、providerInstanceId、status，但缺 projectId、activeRunId、parentThreadId。不能把缺值当作根线程或默认项目。

1. 测试驱动使用空项目、独立数据目录、回环地址和随机标题。提供方按[阶段二](PHASE-2-HOST.md)的固定路径请求列表，并验证断开后的旧连接被拒绝。
2. 外层驱动在本次数据目录执行 thread show --messages 0 --json。要求标题匹配、提供方为 readLab、状态为 running、父线程明确为空，核对项目、线程及活跃运行。只传递必要字段，不转发原始输出。
3. 两端共同字段一致后才授予 150 秒单次读取资格。Computer 新会话使用空 MCP 列表，提示仅含固定脚本路径及操作要求，不含校验值。脚本不接受参数，独占创建 status 请求。
4. 宿主重新执行上述双来源核验，比较授权快照，检查取消及过期后才返回 status 与 proof。Computer 只回传 proof。超时或结果不明不得自动重试。

## 尚不能推出的结论

临时目录只用于同一可信用户下的实验通信，不能隔离任意本地命令。两次观察不是事务性快照，断开连接也不等于撤销全部权限。单次入口拒绝重放不证明远程委派恰好执行一次。列表 limit=1 只适用于单线程夹具，不得用于业务项目选取目标。

下一步先用模拟子任务验证父子关系、只读监督与交付状态不变，再验证丢失回执后的对账。生产接入需要可信的宿主身份与受限通信机制；未确认前不进行真实委派、部署或发布。
