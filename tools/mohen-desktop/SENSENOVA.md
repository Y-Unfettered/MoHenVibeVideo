# SenseNova Agent（独立实验）
商汤官方：[API 文档](https://platform.sensenova.cn/docs)，Responses 兼容端点支持本机 Codex（官方说明要求 CLI 0.156.1 或更新版本）。本实验读取账号真实模型目录；只有官方 Responses 文档列出的兼容订阅模型可选择，目录不证明账号剩余免费额度或实际推理成功。

1. 在本机普通 PowerShell 启动 `bun run studio:desktop:agent`。
2. AI 对话 → Agent 与模型 → 更多 Agent，使用在商汤 Token Plan 免费套餐申请的 API Key，点击添加并验证。只发 GET models 查询，不发送项目内容。
3. 切换至 SenseNova，发送前确认云端处理。不会自动切换模型、充值、复用 Codex 登录。6.8 Flash Lite 是免费候选默认；6.9 Flash 与 DeepSeek Flash 可选但必须核对账户套餐，其他真实目录型号保留显示为不可用。暂使用模型默认思考档位。
4. 密钥仅保存于工作台服务进程内，重启后需重新输入；可在设置中断开。请求代理仅监听本机回环、一轮一密钥令牌、一轮 12 次请求上限，真实 API Key 不进入 Codex 子进程或命令参数。CLI 使用独立 CODEX_HOME、项目写入沙盒、禁止命令联网；对话仍保存在项目对话记录内。
5. 实际 Windows 本机首次使用前需审核官方账户的免费套餐和额度。当前未测试真实密钥或付费推理；受控测试的 mock 数据只存在测试，不包含在产品运行路径。

本试验基于 #64 桌面测试版；不覆盖 WorkBuddy 适配分支，不改变用户已有 Codex 全局配置。
