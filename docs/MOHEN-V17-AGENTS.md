# MoHen Studio 三个 Agent 的接入与验收

本版整合前端 #62、后端 #63 和主线全局设置。通过 `bun run studio:desktop:agent` 启用。保留 `bun run studio:agent` 网页开发入口。

| Agent | 身份和模型 | 工程能力与批准 |
| --- | --- | --- |
| Codex | 本机 CLI 登录及模型，保留自定义 ID 和模型思考档位 | 保留项目沙盒与请求批准、帮我批准 |
| 商汤 SenseNova | 独立 API Key，查询真实目录，使用模型默认思考设置 | 云端授权按项目和模型记录。可读工程文本和替换画面文案，不能执行命令 |
| WorkBuddy | MoHen 独立配置中的 CodeBuddy ACP 登录及会话目录 | 仅检测、独立登录和发现。项目与网络隔离尚未通过验收，禁止发送 |

三者各自保存模型与思考选择。切换时丢弃迟到的状态和目录。模型目录只说明服务公布了哪些选项，不证明账号的免费额度。界面不估算余额，实际额度由各自服务确认。参见[商汤使用说明](../tools/mohen-desktop/SENSENOVA.md)。

## WorkBuddy

Windows 可通过 `MOHEN_WORKBUDDY_ROOT` 指定受信任的安装根目录。也会查找 PATH 上的 CodeBuddy 和常见桌面目录。支持扁平安装和 versions 目录，按版本号选取同时具备启动程序与内置 CLI 的最高版本。桌面 CLI 以 Electron 的 Node 模式运行，传入 `--acp --serve`。不要单独运行 `--serve`。

MoHen 独立配置位于 Studio 的 `data/.mohen-workbuddy-profile`，不从桌面软件或其他工作台复制账号。模型发现使用独立探测目录，不在视频项目里运行。登录由使用者点「独立登录」后在官方窗口操作。握手、模型列表、登录成功或设置工作目录均不能证明可安全执行。

桌面版探测进程使用 Node 权限开关，限制文件访问，仅允许写入独立配置。只有显式登录流程允许启动浏览器所需的子进程。禁用内置工具和额外 MCP 配置。独立 CLI 与桌面 CLI 的实现能力可能不同。两者均保持执行关闭。

逐项审批与项目、对话、运行和请求 ID 绑定。只允许一次，拒绝、取消和到期均不能放行。切换目标、重复使用、未知工具、命令、网络请求和危险路径会被拒绝。即使审批通过，也不能替代操作系统隔离。

## 验收方法

- 先运行 `bun run build`，再运行 `bun run --cwd packages/studio-server test mohen` 和 `bun run --cwd packages/studio test src/mohen`。桌面测试使用 Node 测试运行器运行 tools/mohen-desktop 下的 test.mjs 文件。
- 在安装有 WorkBuddy 的 Windows 主机执行 `bun run tsx tools/mohen-desktop/probe-workbuddy-boundary.mjs`。脚本使用临时文件、无凭据配置、版本命令和本机临时端口。未拒绝越界访问时返回非零。即使这些检查均通过，也需要独立证明只允许服务必需的网络目标，再验证实际 CLI 的拒绝行为。该脚本不启用发送。
- 验收使用独立视频工程。确认新建、改标题、停止下一轮后不再写入、历史可用。在工程目录运行 HyperFrames lint 与 check，均通过后再检查预览、录屏下载和视频导出。未完成真实账号推理或未得到浏览器画面时，不应将协议测试记为整体验收通过。
