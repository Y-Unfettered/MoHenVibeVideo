# V19 WorkBuddy · 真实工程执行链路修复（测试版）

## 基线与范围

- main: `1a5e82bea6f6a06a8f9cfb91c31e652706786281`
- 保留 Astra 已提交的原生元素引用改动 `07fee1b8`（test/hyperframes-chat-runtime）。
- 不依赖 HyperFrames 官方闭源桌面应用，不复制其安装包代码。WorkBuddy 仍是独立安装的 ACP Agent，保持已验证的独立登录和项目工具边界。
- Codex 不消耗真实额度；本次不改变完全访问权限、付费模型选择或云端授权策略。

## 修复项

- 模型返回 final 不等于任务已经完成。源码发生修改后，在最终 revision 未执行 lint/check 时自动执行原生工具；真实失败反馈给模型继续修复；检查未通过不提交。
- 已生成的 snapshot/render 必须属于最后修改后的 revision。旧产物不能冒充最终成片，要求模型重新生成；不擅自自动执行需批准的导出。
- WorkBuddy 初次格式错误或单次 token 截断允许一次纠正；未经授权工具立即停止。真实 ACP `max_turn_requests` 如实报告，不伪装成 MoHen 的任务轮数限制。
- ACP initialize 明确声明 image prompt 能力时，经现有项目云端授权附带当轮生成的真实 PNG；图片只从当前 revision 暂存产物读取，限制每次请求大小，不发送任意路径或外部文件。未声明能力或图片未附带时继续使用结构化报告，不声称模型看见画面。
- 空截图和跳过浏览器检查不算成功。长源码提供 read_project_range，结构化工具结果保持合法 JSON，不在 JSON 中间截断。
- 公共原生工具适配改动保留商汤回归约束，不增加任意命令、网络访问或授权范围。

## 验收

- Studio Server 8 个测试文件，132 项通过（含真实 Chromium/HyperFrames 原生检查、截图和 MP4）。WorkBuddy fixture 使用 ACP JSON-RPC 控制响应，不是真实云端模型；其中实际生成白色方块横移、变圆动画并检查 3 张 PNG、MP4，真实 PNG 通过宣告 image 能力的 ACP fixture 验证。
- Studio 4 个测试文件，49 项通过，包含 Astra 元素引用、模型与对话状态。
- Studio Server TypeScript、变更文件格式、lint、git diff --check 通过。
- 真实用户 WorkBuddy 模型、Windows Electron、模型视觉内容理解、长期会话恢复及安装包完整验收尚未完成。不能据此宣告这些功能完成。

## 下一步

在独立 Windows 临时工程上用用户指定非付费 WorkBuddy 模型完成一次受控短视频任务；核实实际模型目录、审批、修改、截图和导出。禁止使用用户现有项目、Codex 额度或付费模型；测试完保留报告和成片。

## 2027-01-01 Windows 真机补充验收

通过独立克隆精确验证 PR #72 的原始候选树 `5a38acefb731505683d16755891a07d01b5ae2a4`，未修改用户当前检出或真实视频工程。

- 真机 ACP 独立认证通过。最初返回 9 项旧模型目录；随后获取到完整 23 项目录（包含 `deepseek-v4.1-flash`、`deepseek-v4.1-flash-paid`，分别标注 x0.00、x0.11）。不根据名称猜测模型或免费额度。
- 首次 GLM-5.1 请求被 ACP 拒绝，日志出现 invalid session mode；未执行工程工具。首次 DeepSeek 配置确认失败，未发送推理。后续真实 ACP 精确确认 DeepSeek-V4.1-Flash 后执行。
- 用户指定的 `deepseek-v4.1-flash` 原生会话真实执行 10 轮、14 项操作。读取官方 HyperFrames SKILL.md（8030 字符）、源码和素材，首次修改失败后自主读取并修正、根据检查反馈再次修改。
- 真机 HyperFrames lint ×2、check ×2、snapshot ×1、render ×1 全部 exit 0，实际发送 5 张及 9 张 PNG 画面块，最终模型回答并提交源码/产物。
- 输出 9 张 PNG 与 1 个无声 MP4；ffprobe 验证 H.264、640×360、30 FPS、120 帧、4.000 秒、23706 字节。元素白方块横移并变圆；确认源码修改并保存。
- 以上为真实 WorkBuddy ACP + MoHen 源码执行层验收，不是 Electron UI 操作或安装包验收；未验证全部模型的图像理解能力。
- Windows 使用完整桌面 Chrome 的初次定向回归 75/78，三项真实渲染失败或超时；使用已安装的官方 HyperFrames headless shell 的 WorkBuddy 原生受控回归 1/1，通过 26.8 秒。后续收尾改用 HyperFrames 自身可信缓存解析器优先选取 headless shell，Studio 浏览器仅作 fallback；同时等待真实模型目录异步更新，保留提供方倍率标识，严格确认实际选定 ID，给出脱敏错误类别。
- 未充值、未用 Codex。用户的原工作台分支与未追踪文件保持原样。
- 最终收尾代码 Windows 自动发现原生官方 Headless Shell（158.0.8127.88），四个定向测试文件 **80/80 通过**，包含商汤与 WorkBuddy 实际原生渲染 fixture；无需配置外部浏览器。云端服务端 8 个文件 **134/134 通过**，Studio 原回归 49/49，服务端 TypeScript 与变更 lint/format 通过。
- 最终代码无推理复测真实 WorkBuddy：认证 ready，完整 23 项目录；DeepSeek-V4.1-Flash · x0.00 与 DeepSeek-V4.1-Flash（付费标识） · x0.11 区分显示。模型档位按 ACP 真实返回。未重复真机模型推理。

## 14:19 用户反馈：第二轮贝塞尔缓动失败
- 真机桌面首轮 DeepSeek-V4.1-Flash 成功修改并检查既有视频；第二轮成功执行 read_project，之后模型连续未返回合法 JSON。未执行第二轮编辑或保存，非 HyperFrames 贝塞尔能力问题。
- 修复了严格结构化模式的格式恢复：保留用户任务及最后一批真实工具数据，针对不完整 JSON 优先小范围单操作，可恢复连续格式错误。只接受严格操作结构（或唯一无歧义的 JSON 代码块）；未知工具、额外参数及直接原生执行仍拒绝；提供方限额仍照实报告。无总任务轮数限制。
- 定向回归 65/65：模拟连续两次格式错误后，恢复工程编辑并通过真实 HyperFrames lint/check/snapshot/render，从已有线性动画修改为确定性三次贝塞尔缓动并生成 MP4；持续无效则不发布草稿。TypeScript 与变更 lint/format 通过。未再次使用真实用户模型或修改用户工程，桌面真实模型复测待确认。
