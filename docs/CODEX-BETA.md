# Computer × Codex Beta 使用指南

仅适用于已核验的 Windows T3 Nightly、已登录并连接设备的 Computer 和已配置的 Codex。它使用 T3 内置工具，不开放外部 MCP。

## 安装或升级

准备 Node.js 22.13+、Git 和官方 Perplexity CLI。先启动过 T3，确认没有正在运行的任务。以下 PowerShell 命令使用独立目录，不覆盖已有仓库：

```powershell
git clone --branch feature/v2.1-personal-beta --single-branch https://github.com/drunkingcloud/plainplugin-perplexity-t3code.git perplexity-t3code-beta
cd perplexity-t3code-beta
npm.cmd test
node install.cjs --beta
node doctor.cjs --beta
```

若已在这个分支，先确认工作区干净，再用 `git pull --ff-only` 更新并执行最后三条命令。测试或检查失败时先排查，不要继续发送任务。安装复用只读预览的提供方 ID，不会出现两个预览入口。若列表没刷新，等任务结束后重启 T3。

## 第一次委派

1. 在项目中新建线程，选择 Perplexity Computer (Codex Beta)，建议选择 Supervised 和默认模型，不使用 Plan。不要复用旧的只读线程。
2. 可先发 /t3-check 检查宿主与模型，或用 /t3-status 查看当前项目的状态计数。两者不提交模型提示。
3. 直接输入「让 Codex 只读检查这个项目的测试覆盖，指出三个缺口并列文件路径，不修改文件」。也可用 /codex 加任务。把必要背景写进任务，不附加文件。普通聊天不自动委派。
4. 对照回显的任务、目标和用量，五分钟内单独回复界面给出的「确认委派 XXXXXXXX」。不要照抄文档占位符。取消请发「取消委派」。普通聊天、重启或换线程后不要沿用旧码。
5. Computer 判断是否派发，Codex 在当前项目受审批模式下执行，Computer 根据返回摘要审阅。检查子线程中的审批请求。若建议返工，先核对整段意见，再单独回复新的「确认返工 XXXXXXXX」。最多返工一次。审阅不是独立的代码或测试验证。

## 限制与故障

- 确认码在当前 ACP 会话内最多有效五分钟。若 T3 回收会话，可提前失效。若明确提示提供方未启动且未派发，可新建线程后及时确认。返工消息包含原任务和修正意见，要求不回读线程；这是指令，不是工具沙箱。遇到题目范围之外的审批请拒绝。

- 一次初始确认最多两次 Computer 提示和一次 Codex 任务；返工另加一次 Codex 和一次 Computer。由各自账号承担用量。不要发送秘密。
- 任务上限 6000 字符，结果上限 8000，审阅正文上限 4000。超限拒绝，不静默截断。模型只收到必要的任务和结果，原生会话自身仍有历史。
- 仅支持新建的原生会话。恢复、工具代发、未知封装、额外内容及 Plan 不授予委派能力。若提示进程已绑定会话，换新线程。更新 T3 后若校验失败，需重新审查对应版本。
- 每次观察最多五分钟。停止等待不会撤销远端任务。发送后超时、回执不明、审批待处理时请先看 Codex 子线程，勿直接重复下单。独占账本防止同一确认重发，重新申请确认码代表新请求。

## 回退

没有活跃任务时，在安装所用的仓库执行 `node install.cjs --beta --rollback`。每次只退回上一次安装，可能是较早的 Beta 或只读预览；首次安装没有前一版本时会移除该入口。也可以直接切回独立的稳定提供方。

诊断中的 `match: true` 只说明运行文件与当前源码一致，不能证明模型或委派成功。详见[界面验收记录](BETA-ACCEPTANCE.md)。
