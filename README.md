# plainplugin-perplexity-t3code

[English](README.en.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT 许可](LICENSE)

[![Windows CI](https://github.com/drunkingcloud/plainplugin-perplexity-t3code/actions/workflows/ci.yml/badge.svg)](https://github.com/drunkingcloud/plainplugin-perplexity-t3code/actions/workflows/ci.yml)
![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-38763b)

独立社区项目，非 Perplexity 或 T3 Code 官方产品。仅在可信工作区使用，Plan 模式不是系统沙箱。

面向 Windows 的 T3 Code 智能体提供方，通过 ACP（Agent Client Protocol）连接已登录的 Perplexity Computer。当前公开版本 **v2.0.0**，在 T3 中选择 **Perplexity Computer**。不需要单独的 API Key，真实任务会使用账号的 Computer 用量。

## 选择安装入口

| 入口 | 安装命令 | 能做什么 |
| --- | --- | --- |
| Perplexity Computer | `npm.cmd run deploy` | 常规对话，不开放 T3 工具 |
| [T3 Read Preview](docs/T3-READ-PREVIEW.md) | `node install.cjs --preview` | 手动查询项目线程状态，不委派 |
| [Codex Beta](docs/CODEX-BETA.md) | `node install.cjs --beta` | 确认后派发、监督、审阅，最多一次同线程返工 |

两个预览模式共用同一入口，安装其中一个会替换另一个，不替换稳定入口。要试用委派，请按 [Beta 安装与回退指南](docs/CODEX-BETA.md) 获取本分支，不要下载稳定版 ZIP。

**2027-01-02 实测：** 已通过真实 T3 界面完成一次委派和一次原线程返工，但返工未交付合格答案。修订后的返工提示只通过离线测试。[验收记录与限制](docs/BETA-ACCEPTANCE.md)

## 首次使用稳定入口

先安装 Node.js 22.13+ 和官方 Perplexity CLI，完成登录、连接设备，并启动过一次 T3 Code。可从 [Releases](https://github.com/drunkingcloud/plainplugin-perplexity-t3code/releases/latest) 下载附带的 perplexity-t3code 版本 ZIP，解压后在含 package.json 的目录从 npm.cmd test 开始执行。也可以安装 Git 并在 PowerShell 中克隆源码：

~~~powershell
git clone https://github.com/drunkingcloud/plainplugin-perplexity-t3code.git
cd plainplugin-perplexity-t3code
npm.cmd test
# 以下命令会修改本机 T3 配置，确认没有正在运行的任务后再执行
npm.cmd run deploy
npm.cmd run doctor
~~~

打开新对话，选择提供方后发送 `/backend`。预期看到版本、实际后端、路由模式和 MCP 状态。若要验证模型回复，再发一条不含项目内容的短消息。

## 项目文档

| 你要解决的问题 | 入口 |
|---|---|
| 项目范围、名称、上游关系 | [PROJECT](docs/PROJECT.md) |
| 能力边界、协议行为与验收 | [SPEC](docs/SPEC.md) |
| 请求流、模块职责与存储 | [ARCHITECTURE](docs/ARCHITECTURE.md) |
| 为什么采用当前设计 | [设计决策](docs/design-decisions.md) |
| 常见故障与恢复 | [PITFALLS](docs/PITFALLS.md) |
| 下一版本的优先级与完成条件 | [ROADMAP](docs/ROADMAP.md) |
| 接手项目、验证与交付 | [HANDOFF](docs/HANDOFF.md) · [AGENTS](AGENTS.md) · [变更记录](CHANGELOG.md) |

## 日常使用

先在新会话中选择模型、推理强度和速度。发送 /backend 查询本次路由。Exec 还提供 /status（设备、模型、网页地址）、/open（会话链接）、/usage（当前会话用量）、/diff（远端差异）。这些查询不会把命令转发给模型。没有真实对话前后三项可能无记录。

只在可信目录使用。T3 的权限档位不是 Exec 的安全边界。收到授权要求时请在官方会话中核实，不要自动批准。T3 自带的 t3-code 服务仅作为可选项跳过，其他外部 MCP 请求会被拒绝。/backend 显示 MCP: off，不代表可以使用 T3 的 MCP 工具。

| 功能 | 原生 ACP | Exec |
|---|---|---|
| 模型 | 读取实时目录，按模型提供强度等选项，能否中途切换取决于 CLI | 已发送的会话固定模型，需新建或分叉后再选 |
| 附件 | 上游处理本地图片和 ACP 资源，实际解析能力取决于后端 | 临时副本随 --attach 发送，结束后清理 |
| 历史 | 校验本地绑定；无绑定时核对当前项目列表，恢复结果以官方响应为准 | 映射按工作区校验，load 从官方导出恢复用户与助手文本，不重放工具和附件 |
| 分叉 | 不声明，不能把进程临时编号当成可恢复任务 | 显式 exec 模式声明 ACP session/fork，首轮才创建远端分支，T3 是否显示入口由客户端决定 |
| 权限 | /plan on 拒绝上游发出的变更类授权请求，/plan off 退出。不是系统沙箱 | 不支持 Plan；交互请求停止并提示去官方会话处理 |
| 技能 | 查看动态命令列表 | /skills 列表，首轮 /skill 名称 请求 |

每轮最多 10 件附件，总计不超过 20 MiB。文件链接必须位于项目目录内，不要上传敏感资料。斜杠命令和附件分开发送。/open 仅提供网页地址，不自动打开浏览器，不会导入其他工作区的任意网页对话。用量通知以官方返回为准，可能延迟，不作账单依据。

本地源码 v2.0.1（未发布）在原生提交前对最终文本块按双换行拼接、40,000 个 Unicode 码点预检。短请求也可能包含 T3 补发的历史和指令。超限只报长度，不截断或重发；通过预检不保证官方接受。

## 路由

T3 ↔ bridge.cjs → router.cjs → native.cjs（上游 IchenDEV → 官方 ACP）或 exec.cjs（官方 exec --json → turn.cjs / events.cjs）。两个后端共用上游的 JSON-RPC 实现；Exec 还复用 CLI 定位、命令定义和查询方法。

| 模式 | 新会话策略 |
|---|---|
| auto（默认） | 原生初始化与新建会话单次请求限 10.5 秒。仅本地等待超时才释放该实例、回退 Exec，并在 15 分钟内跳过探测。冷却结束后下一个新会话重试。 |
| exec | 跳过原生探测，适合当前原生服务不稳定的环境。 |
| native | 只试原生，初始化和会话建立各限 20 秒；用于排错。 |

可在 T3 的提供方环境变量中设置 PPLX_T3_BACKEND，或手动启动时用 node bridge.cjs --backend=exec。参数优先。模式只控制新会话；恢复时有本地映射的会话继续 Exec，其余走原生，失败就报错。不重放任务、不对授权错误降级。原生超时可能留下未发消息的空会话。自动模式只声明两边都能提供的基本能力，未开放全部上游接口。

## 维护命令（PowerShell）

要求 Windows、Node.js 22.13+、官方 CLI 已登录且设备在线，并至少启动过一次 T3 Code（默认用户目录）。解压源码包后在含 package.json 的目录运行以下命令，无需 npm install。新电脑请重新登录，不复制旧设备的登录数据和会话映射。

~~~powershell
npm.cmd test          # 本地离线回归，不跑上游的实机测试
npm.cmd run doctor    # 查看设备、版本、缓存、源码与部署是否一致
npm.cmd run deploy    # 无任务运行时使用；备份后切换 T3 入口
npm.cmd run rollback  # 回到前一次部署，仅修改相关提供方
npm.cmd run uninstall-provider # 移除提供方注册，保留备份、部署目录和历史
npm.cmd run upstream  # 只读查询上游稳定标签，需要 Git 和网络
npm.cmd run release   # 仅在有完整 Git 历史的干净主仓库运行，生成 dist 下的源码 ZIP
~~~

部署会保留 perplexityComputer 实例 ID，停用识别到的独立 perplexityEnhanced，保留其配置。每个部署目录内的 previous.json 指向上版入口。回滚一次只退一个部署，连续发布相同版本时先核对路径。回退到旧版不会把新原生会话变成 Exec 会话。

## 数据边界

- %LOCALAPPDATA%\perplexity-t3code：模型缓存、native-timeout、sessions 下的 Exec 映射及 native 下的原生目录和模式记录。映射含项目路径、模型、推理档位和会话 ID，不记录正文。已保留 v1.5 格式。不要在不同账号间共享映射。
- %USERPROFILE%\.t3\tools\perplexity-computer：运行副本和旧版本，不在此直接开发。
- %USERPROFILE%\.t3\userdata：T3 配置及升级前备份，可能含私人设置，不上传。T3 和官方 CLI 各自管理对话和登录状态。

详细维护流程见 [AGENTS.md](AGENTS.md)，已验证范围见 [CHANGELOG.md](CHANGELOG.md)。

## 上游与协议

- [IchenDEV/perplexity-computer-acp v0.1.0](https://github.com/IchenDEV/perplexity-computer-acp/tree/v0.1.0) 保留在 vendor/ichen，适用[上游 MIT 许可证](vendor/ichen/LICENSE)，版权归 IchenDEV。此工程不是其官方发行版。
- [官方 CLI 事件和停止语义](https://github.com/perplexityai/perplexity/blob/main/docs/automation/headless-exec.md) · [T3 ACP 提供方](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/providers-acp.md)
