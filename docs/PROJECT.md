# 项目说明

让 T3 Code 使用本机已登录的 Perplexity Computer，保留模型、推理选项、会话和工具事件。目标是让用户能判断每轮请求走哪条路径、失败时能否安全恢复，而不是让两个后端看起来完全一样。

| 标识 | 用途 |
|---|---|
| [drunkingcloud/plainplugin-perplexity-t3code](https://github.com/drunkingcloud/plainplugin-perplexity-t3code) | 私有主仓库，默认分支 main，远端 origin |
| perplexity-t3code | 现有 Node 包名、源码包前缀与本地数据目录名，不随仓库改名 |
| perplexityComputer | T3 实例 ID。升级时保留，避免旧对话失去提供方关联 |
| Perplexity Computer | T3 中显示的名称 |
| vendor/ichen | [上游 v0.1.0](https://github.com/IchenDEV/perplexity-computer-acp/tree/v0.1.0) 的 Git subtree，包含独立的 [MIT 许可](../vendor/ichen/LICENSE) |

## 边界与责任

- 本项目维护本地桥接、协议适配、诊断和安装。账号认证、远端任务、模型供应、费用与设备连接由官方 CLI 和服务负责。
- 目标环境是 Windows 和默认 T3 用户目录。其他系统、定制数据根目录和跨账号迁移未经验证。
- 不托管服务，不代存 API Key，不自动批准授权，不承诺固定的模型数量。不是 T3 或 Perplexity 官方发行版。
- 主项目使用 [MIT 许可](../LICENSE)，上游保留独立版权声明。授权许可不改变仓库可见性。公开前需另行确认历史作者信息、私密报告渠道及发布范围。

## 如何判断项目状态

已发布行为看 [SPEC](SPEC.md)，实测记录看 [CHANGELOG](../CHANGELOG.md)，待办看 [ROADMAP](ROADMAP.md)。检查实际安装时以本机 doctor 和新对话结果为准，不能只看 Git 标签。
