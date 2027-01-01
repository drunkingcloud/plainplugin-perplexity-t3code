# 第六阶段｜同一子线程返工

隔离 T3 --supervise 实测：sends=1，revisions=1，sameThread=true，delivery=queued，verified=true，closed=true。60 项离线测试通过。两次提交首轮请求与两次提交返工请求，各自只发出一次。宿主提前写入两个独立逻辑键，避免提供方重启时重新生成。

领取首轮合成结果后，通过 t3_thread_send 向相同子线程发送固定返工。首次检查只接受 started，实机却返回 queued，第二次子端请求也确实到达。修订为仅将 started 或 queued 作为待确认回执；拒绝插话、强制重启、换线程、复用或缺少任务及运行标识。再观察 running 和 completed，按新 taskId 领取新结果，核对新 childRunId 与第二份随机值。排队本身不表示完成，不能因此自动重发。

仅验证固定程序之间的编排与回执，不代表模型理解或完成了实际返工。测试环境不存在其他写入者；不能据此解决多人并发操作同一子线程的竞态。
