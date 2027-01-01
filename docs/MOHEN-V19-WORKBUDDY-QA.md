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
