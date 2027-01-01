# 第八阶段｜隔离编排与真实 Computer 只读联合验收

63 项离线测试通过。--audit 与 --audit-live 分别新建隔离 T3，两个固定程序完成委派、监督、同线程返工与 51,653 字符证据核验。只有运行、完成、验证、同线程、关闭连接均为真且首轮和返工各发送一次，才允许继续。T3 子进程退出后，从已与第二轮 task_status 精确匹配的合成值生成只读校验值。另建临时目录，只交付 completed 和校验值，不复制实验数据目录。

本地 --audit：matched=true、replayDenied=true。单次 --audit-live：Computer ended=true、matched=true、calls=1。真实提示不含答案、无 MCP 配置。初次与返工计数分别为 1，返工 delivery=queued，说明长度 192。未重试真实提示。--audit-live 与 --computer-live 都消耗真实账号用量，禁止自动运行。

这证明真实 Computer 能读取测试宿主已核验的返工结果，不证明它发起了写操作、理解了任意业务结果或能直接使用 T3 MCP。文件分目录不是操作系统沙箱。
