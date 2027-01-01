# 第四阶段｜真实 T3 编排，固定程序模拟智能体

Windows 隔离实例执行 node test/t3-host-probe.cjs --supervise。readLab 通过 T3 自带 delegate_task 指定 workerLab，无模型、无外部命令输入，不接触日常项目。两个 ACP 提供方均为测试代码。

实测 running=true、completed=true、verified=true、closed=true。子端在收到任务后生成随机值，等待父端看见 running 才允许完成。父端按委派回执中的 childThreadId 与 providerInstanceId 筛选列表，看到 completed 后才调用一次 task_status。要求 taskId、childThreadId、childRunId、提供方一致，workState=result_available、无未完成子运行且结果精确匹配。只回传布尔验收结果。

状态观察仅用 t3_thread_list。安装包 startup261-CnfSr2Ct.mjs 的 listThreads 读取项目列表与线程快照；task_status 说明领取结果会标记交付。未独立检查数据库交付标志，因此只确认调用顺序，不保证全部版本零副作用。不能用 thread show 或 t3_thread_read 替代观察。参见[上游工具实现](https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/mcp/toolkits/orchestrator/tools.ts)。

限制：只允许两个测试线程，线程完成不等于子任务树结束。只能对受控夹具领取结果，暂不开放真实委派。下一步验证丢回执、恢复及重复调用。
