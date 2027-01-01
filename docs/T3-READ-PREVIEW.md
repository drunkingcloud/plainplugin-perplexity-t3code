# v2.1 本地预览：T3 项目线程状态

稳定提供方继续默认关闭 MCP。独立预览只在可信本地 T3、显式选择原生和精确的 T3 托管注册时可用。

1. 安装：`node install.cjs --preview`，检查：`node doctor.cjs --preview`。
2. 在 T3 新建 **Perplexity Computer (T3 Read Preview)** 会话。分别发送 `/backend` 和 `/t3-status`。
3. 不接受参数；显示当前项目最多 10 条线程的状态计数，不表示项目总数，不显示标题、正文、任务标识或连接参数。这个斜杠命令不是模型自主调用。
4. 移除：`node install.cjs --preview --uninstall`。不修改稳定提供方或其他提供方条目。

离线运行 `npm.cmd test`，隔离实机运行 `node test/t3-host-probe.cjs --preview`。后者走生产桥接和真实 T3 托管工具，校验合成根线程正在运行，测试期间不会提交模型提示。无正确注册、恢复会话、关闭或取消时不交付结果。外部工具和委派尚未开放。
