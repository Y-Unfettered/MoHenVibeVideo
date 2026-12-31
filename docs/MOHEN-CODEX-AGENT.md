# MoHen 本机 Codex Agent（首阶段）

## 使用方式（Windows）
1. 在 PowerShell 检查 `codex --version`。若未安装：`npm install -g @openai/codex`；确认 Node/npm 已经安装。
2. 用 `codex login` 登录自己的 ChatGPT/Codex 账号；账单和使用额度由自己的 Codex 账号承担。`codex login status` 只检测登录状态。
3. 停止旧工作台，从 Windows 开始菜单打开普通 PowerShell（不要从 ChatGPT/Codex 桌面任务的受保护进程启动），在本项目根目录执行 `bun run studio:agent`。普通 `bun run studio` 仍可使用，不启动 Agent。
4. 仅打开可信的本地项目，进入工程中的 AI 对话，连接状态显示已登录后发送指令，或用 Ctrl+Enter。发送后可查看真实 Codex 回复及活动；停止会终止本次任务，不自动回滚已经完成的文件修改。必要时查看项目历史、撤销或恢复版本。
5. 如需发起另一段对话，先等待本项目已有的任务结束。每个项目/对话对应独立 Codex 会话。同项目的另一段对话不会恢复旧会话，也不会附带其他对话内容。
6. 素材和画布时间/位置引用通过现有结构化上下文传递。Codex 读取项目及 HyperFrames 本地 Skill，直接编辑工程文件。预览沿用原生文件监听，项目历史沿用原生历史窗口。这一阶段不假装 CLI 已经通过浏览器 WebMCP 直接调用 12 个工具；后续可接入真实桥接。
7. 在首页/灵感输入时先选择或创建项目，进入工作台对话发送；无项目草稿仍不自动执行 Agent。

## 安全边界
- Agent 是额外的本机执行能力，因此默认关闭，`studio:agent` 是明确启用入口；不用于不可信项目或共享/外网工作台。
- 仅 loopback 请求，拒绝跨来源和转发，采用现有写请求同源校验；拒绝目录联接、符号链接项目及路径越界。Codex 以 workspace-write 调用，审批策略 never（不自动提权）、禁止 shell 工具网络和额外可写路径，不使用 full access。模型本身仍须联网；不另存认证凭据。
- 每项目单任务，拒绝回收正在执行 Agent 的项目；任务超时 20 分钟，服务器关闭时停止。任务停止不等于回滚。
- 真实运行记录和 Codex 会话 ID 保存在本机 Studio data/.mohen-agent-runs，按项目物理目录身份、对话 ID 隔离。已完成的问答同步到项目自身的 mohen-workspace.json；会话 ID 不从浏览器输入，不读 Codex 私有会话文件。
- 若用于外部下载/不可信 HTML，需要先完成原生隔离预览兼容性验收；同源编辑器中的恶意项目脚本不应被视为可信。
- Agent 默认是视频内容创作模式：用户明确授权的当前项目内可逆创作修改直接执行并验证，含 HyperFrames/GSAP/HTML 代码；不加载软件开发六步法、任务看板、文件占用登记、开发 Git 分支或归档。若目标变为开发工具本身则交由独立开发会话。高风险操作和权限边界保持不变。
- 当前只支持 Codex CLI；不伪装其他模型、未登录账号或虚假 AI 答复。不在未获授权的情况下自动安装、登录、充值或切换账号。

## Windows 真机限制与检查
- 已确认 Windows npm Codex CLI 0.166.0 安装且 ChatGPT 登录有效，真实 JSONL 会话创建、模型回复、turn.completed 均有效。
- 从当前桌面受保护进程启动 CLI 时，实际文件写入未成功：Windows 包身份校验拒绝执行（`registered Core process has no package identity`）。本版本对此环境明确拒绝启动独立 Agent，运行中也识别该错误，保留沙盒配置；未做不安全的权限绕过。
- 独立普通 PowerShell 启动后的真实模型编辑与续接需在用户正常工作台环境完成验收。如仍有 Windows 沙盒错误，停止并排查官方 CLI 安装/兼容，不关闭沙盒。
- UI 中「回复完成」仅代表 Codex 对话结束，不是文件修改已经核验；实际改动以工程文件及预览为准。

## 检查
- 专项测试以可控子进程模拟 Codex JSONL 事件以验证传输、会话、文件写入、持久化、取消、地址限制和项目隔离；这与真正模型输出质量验收是两件事。
