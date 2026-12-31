# perplexity-t3code

Windows 上的 Perplexity Computer → T3 Code ACP v1 本地适配器。当前为 1.5.0-beta.1。使用已登录的官方 CLI，运行时无第三方 npm 依赖。仅在信任的项目中使用，底层 Computer 会话可操作本机工作目录。

## 在本机使用

T3 中新建对话，选择 Perplexity Computer、模型和推理强度。首次发出消息后，切换模型或档位请新建会话。不要把 T3 界面上的权限模式当成底层 CLI 已实施的限制。涉及额外授权时在官方 Computer 会话中处理，本程序不代为授权。

前提：Windows、Node.js 22+、官方 Perplexity CLI 已在个人终端登录、本机已有名为 perplexityComputer 的本地 ACP 提供方。安装脚本只升级该实例，不是新电脑的一键安装器。退出正在执行的任务后再切换版本。

~~~powershell
npm.cmd test
node install.cjs
# 回退到本机保留的 bridge-v2.cjs（v1.0.0），不覆盖其他提供方
node install.cjs --rollback
~~~

每次安装均在 %USERPROFILE%\.t3\tools\perplexity-computer 下生成独立副本。修改源代码不会影响运行中的版本。配置备份和 settings.json 同目录，可能包含用户设置，不要上传。Git 标签 v1.0.0 是原始单文件实现。

## 模块和数据

- bridge.cjs：ACP 握手、模型目录、推理档位、session/new、session/resume、session/prompt、session/cancel 和 session/close。
- events.cjs：接收 CLI 公开事件，将消息增量、进展、工具状态和差异片段转换为 ACP 通知。不把截断的 diff 当作完整文件。上游一次性发送的正文不会伪装成逐字流。
- turn.cjs：通过标准输入传入提示，解析 NDJSON；收到取消时仅对本次会话 ID 请求 stop。无确认时提示核查。超时上限 30 分钟；Windows 下退出后最多另等 450ms 以排空管道。
- store.cjs：%LOCALAPPDATA%\perplexity-t3code 下保存模型目录和 sessions\<ACP ID>.json。映射只含工作目录、模型、推理档位、Computer 会话 ID，不记录正文。T3 和官方 CLI 自己的记录不在此限制之内。建议切换账号前隔离旧映射。不要迁移凭据。

## 测试和已知边界

默认 npm 测试是离线测试。node test/live.cjs 仅在用户自己的终端手动运行，会建立真实会话、消耗账号用量并创建临时测试文件。该测试需要 Gemini Neon Low、本机连接和工作目录访问能力。助手进程不能自行启动设备守护进程。

已通过运行中的 T3 验证：使用 Gemini 4 Neon Low 写入测试文件，结束空闲适配器后续聊，重新安装后读取该文件并复述先前约定。T3 事件中可见 tool_call 和 file_change。仅 v1.5 起创建且保存过映射的会话支持恢复；客户端须提交原 ACP ID 和相同工作目录。

待人工验收：在 T3 发起一个耗时的无副作用任务，点击停止，核对对应网页任务已停止；检查增量显示、已截断的 diff、完整桌面重启恢复。尚未实现附件上传、权限弹窗、旧会话导入及中途换模型。

## 协议资料

- [Perplexity CLI 事件结构和停止语义](https://github.com/perplexityai/perplexity/blob/main/docs/automation/headless-exec.md)
- [Perplexity CLI 命令](https://github.com/perplexityai/perplexity/blob/main/docs/reference/cli-commands.md)
- [T3 Code ACP 提供方](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/providers-acp.md)
