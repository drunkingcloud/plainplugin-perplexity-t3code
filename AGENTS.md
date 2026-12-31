# perplexity-t3code 维护交接

面向用户的说明用简体中文。先读 README.md 和 CHANGELOG.md，再检查实际设备，不要依赖旧聊天里记录的路径、版本或结果。这里是主仓库；不要修改同级原版或把部署目录当作源代码。未经用户授权不要推送或发布。

## 每次维护

先看 [HANDOFF](docs/HANDOFF.md) 和 [ROADMAP](docs/ROADMAP.md)。origin 指向私有主仓库，upstream 只读。修改行为时同步 SPEC 和测试；修改模块关系时更新 ARCHITECTURE；改变关键取舍时追加设计决策。禁止把私人会话、设置或本机日志写入文档。

1. 确认工作目录、git status -sb、git log -3、git remote -v 和 npm.cmd run doctor。工作区有改动时先辨认归属，避免覆盖用户修改。doctor 的 match 只验证运行文件，不证明对话可用。
2. 确认当前 CLI 的 computer acp --help、device status 和模型目录；只输出必要状态。不要读取或拷贝登录令牌。设备离线时由用户在自己的终端运行官方 CLI 的 device connect。不要绕过守护进程限制。
3. 先写能复现问题的测试。用 npm.cmd test 跑离线套件。test/live.cjs 是可选实机脚本，涉及真实账号用量和临时文件，不能当作普通单测。优先用 T3 临时对话验证。不要在用户现有会话中注入测试提示。
4. 发布前确认无活跃任务。更新 package.json 和 CHANGELOG.md；新增运行文件要同时检查 install.cjs 的复制清单和 doctor.cjs。部署后复验模型、档位、/backend、文本回复和恢复，核查其他提供方未改变。异常时只退相关部署，切勿直接覆盖整份 T3 设置。最后检查 Git 差异、提交并标记版本。

## 不可破坏的约束

- ACP 标准输出只能写 JSON-RPC。不要记录密钥、账号信息、聊天正文。上游调试模式会打印消息片段，默认关闭。
- 探测不提交实际提示。仅新会话建立阶段本地超时允许回退。禁止将已提交、取消中、等待授权、恢复失败的任务重新投入另一个后端。取消只针对明确 thread ID，不使用 last。
- 旧版会话映射必须兼容，校验工作目录，缺失或有误时不能假装恢复成功。不要把附件静默丢掉或把 Plan 降成写入权限。
- 测试关注 Windows 路径、UTF-8、stdout 分包、退出后管道未关闭、权限拒绝、超时及配置回滚。原生测试需通过 node.exe 显式启动 .mjs，不要假设 Windows 能直接执行 shebang。

## 更新上游

vendor/ichen 是保留历史的 Git subtree，不是 submodule。原始标签映射为 ichen-v0.1.0。上游远端 upstream 仅供读取，本机禁用了推送。不要直接改 vendor，也不要直接合并上游 main 到仓库根目录。

1. git ls-remote --tags upstream；核实新版本和许可证。在单独分支用 git fetch --no-tags upstream refs/tags/<版本>:refs/tags/ichen-<版本> 获取固定标签。
2. 检查 git diff ichen-v0.1.0 ichen-<版本> -- src package.json LICENSE，尤其检查进程启动、权限、登录和删除行为。以当前锁定标签代替旧标签。
3. git subtree merge --prefix=vendor/ichen ichen-<版本>。比较 git rev-parse HEAD:vendor/ichen 和 git rev-parse 'ichen-<版本>^{tree}'，两者应一致。若合并有冲突先人工复核。
4. 在 native.cjs 和 exec.cjs 修补兼容差异。更新测试与文档，先用模拟服务，再在授权的测试项目试真实 CLI。不能以 initialize、缓存 ready 或模拟结果替代真实 session/new。

## 可继续的工作

Windows 原生超时已有只读唤醒兼容，保留回归测试。后续优先验收真实权限提示和桌面 Diff，核实官方原生 fork 是否提供可持久化的任务 ID。不要把 T3 内置 t3-code 的可选配置转发给 CLI。修改上游固定版本时同时更新 upstream.cjs、release.cjs 和 README。打包使用 npm.cmd run release，仅供本地，不进行后台定时升级。
