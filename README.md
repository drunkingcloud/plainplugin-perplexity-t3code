# perplexity-t3code

Windows 上的 Perplexity Computer 双后端 ACP 提供方。T3 中继续选 **Perplexity Computer**。此目录是唯一维护入口；同级 perplexity-computer-acp 为原版对照，部署不依赖它。无需另外购买 API Key，真实任务使用已登录账号的 Computer 用量。

## 日常使用

先在新会话中选择模型、推理强度和速度。发送 /backend 查询本次路由。Exec 还提供 /status（设备、模型、网页地址）、/open（会话链接）、/usage（当前会话用量）、/diff（远端差异）。这些查询不会把命令转发给模型。没有真实对话前后三项可能无记录。

只在可信目录使用。T3 的权限档位不是 Exec 的安全边界。收到授权要求时请在官方会话中核实，不要自动批准。未实现本地 MCP 转发；不要把 Plan 模式或受限执行视为两个后端都具备的能力。Exec 只接受文本，换模型请新建会话。

## 路由

T3 ↔ bridge.cjs → router.cjs → native.cjs（上游 IchenDEV → 官方 ACP）或 exec.cjs（官方 exec --json → turn.cjs / events.cjs）。两个后端共用上游的 JSON-RPC 实现；Exec 还复用 CLI 定位、命令定义和查询方法。

| 模式 | 新会话策略 |
|---|---|
| auto（默认） | 原生初始化与新建会话各限 5.5 秒。仅本地等待超时才释放该实例、回退 Exec，并在 15 分钟内跳过探测。冷却结束后下一个新会话重试。 |
| exec | 跳过原生探测，适合当前原生服务不稳定的环境。 |
| native | 只试原生，初始化和会话建立各限 20 秒；用于排错。 |

可在 T3 的提供方环境变量中设置 PPLX_T3_BACKEND，或手动启动时用 node bridge.cjs --backend=exec。参数优先。模式只控制新会话；恢复时有本地映射的会话继续 Exec，其余走原生，失败就报错。不重放任务、不对授权错误降级。原生超时可能留下未发消息的空会话。自动模式只声明两边都能提供的基本能力，未开放全部上游接口。

## 维护命令（PowerShell）

要求 Windows、Node.js 22.13+、官方 CLI 已登录且设备在线、本机已有受支持的 T3 实例。无需 npm install。安装脚本是本机升级工具，不是新电脑通用安装器。

~~~powershell
npm.cmd test          # 本地离线回归，不跑上游的实机测试
npm.cmd run doctor    # 查看设备、版本、缓存、源码与部署是否一致
npm.cmd run deploy    # 无任务运行时使用；备份后切换 T3 入口
npm.cmd run rollback  # 回到前一次部署，仅修改相关提供方
~~~

部署会保留 perplexityComputer 实例 ID，停用识别到的独立 perplexityEnhanced，保留其配置。每个部署目录内的 previous.json 指向上版入口。回滚一次只退一个部署，连续发布相同版本时先核对路径。回退到旧版不会把新原生会话变成 Exec 会话。

## 数据边界

- %LOCALAPPDATA%\perplexity-t3code：模型缓存、native-timeout、sessions 下的 Exec 映射。映射含项目路径、模型、推理档位和会话 ID，不记录正文。已保留 v1.5 格式。不要在不同账号间共享映射。
- %USERPROFILE%\.t3\tools\perplexity-computer：运行副本和旧版本，不在此直接开发。
- %USERPROFILE%\.t3\userdata：T3 配置及升级前备份，可能含私人设置，不上传。T3 和官方 CLI 各自管理对话和登录状态。

详细维护流程见 [AGENTS.md](AGENTS.md)，已验证范围见 [CHANGELOG.md](CHANGELOG.md)。

## 上游与协议

- [IchenDEV/perplexity-computer-acp v0.1.0](https://github.com/IchenDEV/perplexity-computer-acp/tree/v0.1.0) 保留在 vendor/ichen，适用[上游 MIT 许可证](vendor/ichen/LICENSE)，版权归 IchenDEV。此工程不是其官方发行版。
- [官方 CLI 事件和停止语义](https://github.com/perplexityai/perplexity/blob/main/docs/automation/headless-exec.md) · [T3 ACP 提供方](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/providers-acp.md)
