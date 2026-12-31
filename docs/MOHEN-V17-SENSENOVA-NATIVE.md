# V17 商汤本机工程工具链（独立验收分支）

## 根因与边界

`main/f9201ae` 的商汤路径复用了 Codex CLI 的沙盒，而不是由工作台访问工程。Windows `CreateProcess blocked by policy` 时即使 `echo` 也失败，云端对话可以通信，却不能列目录。#68 已将商汤改为官方 Responses function tools，但只允许读取和普通正文替换。本分支基于 #68 `51c087d`，不修改 WorkBuddy 隔离开关，也不恢复 Codex 终端依赖。

本机工作台现在直接解析已有工程、内置 HyperFrames skill 和官方 Responses 函数调用。源文件无需启动 shell 即可读取，允许暂存完整 HTML/CSS/浏览器 JS（遵守 Studio 原有 Node 脚本保护）、字幕及子合成修改。若工程位于含 Node package 的工作区下，现有架构会拒绝独立可执行 JS 文件；使用 HTML 内联 GSAP 创作代码，不放宽原保护。

| Tool | 实际能力 |
| --- | --- |
| list_project / read_project | 安全递归工程列表、读取源码；可查看素材文件名 |
| read_hyperframes / read_skill_reference | 内置 skill 与明确引用的规范 |
| write_source / edit_source / replace_text | 完整或精确修改，先读现存文件；新文件可在允许的工程目录创建 |
| run_hyperframes (lint) | 官方本地 CLI 静态诊断 |
| run_hyperframes (check) | 运行时、布局、对比度、运动检查；可指定时间并保存实际截图 |
| run_hyperframes (snapshot) | 真实关键帧 PNG |
| run_hyperframes (render) | 官方本地 CLI MP4 输出，30FPS、标准质量、单 worker |

不是自由终端：由工作台启动固定的本地 `node --import tsx packages/cli/src/cli.ts`，仅接受以上四个命令以及框架定义的固定参数，不经过 PowerShell/cmd，不运行项目脚本、不 npx 下载、不访问凭证、不删除项目、不安装/发布。渲染控制浏览器代理为 local-only（仅该隔离草稿的渲染服务器直连），远程媒体下载及远程字体子集请求被拒绝，素材和字体应先导入工程。真实 API Key 只在工作台进程内，绝不进入原生工具子进程。无需改变 Windows 沙盒全局权限。

所有更改和检查发生在独立临时工程草稿，安全复制项目本地素材和 Studio 自带的 GSAP。拒绝 symlink/hardlink、项目外路径、内部配置及危险执行文件；原文件须先读取，结束前检查版本。收到完整模型回答且运行未停止才落盘，已修改文件和生成产物冲突时停止；历史窗口保留撤销记录。过时版本的截图/成片不会发布。一个工程一轮，保留 429 冷却、12 次模型请求预算、取消和超时。检查模型可读的内容是结构化发现（时间、布局、重叠、对比度、代码、建议）和实际截图文件名；**未确认选定商汤模型的视觉输入契约前，不伪造直接看图。**

请求批准模式：首次工程修改或导出弹出单次、本轮绑定的批准卡；帮我批准模式：已明确授权的当前项目任务直接执行，仍禁止工程外/任意命令。云端同项目/模型授权仍单独保留。

## Windows 本机真机验收步骤

在独立测试分支保留 main，保存并退出正在运行的工作台：

```powershell
cd D:\MoHenVibeVideo
bun run --filter @hyperframes/core build
bun run --filter @hyperframes/engine build
bun run --filter @hyperframes/studio-server build
bun run studio:desktop:agent
```

如新分支依赖构建不一致，运行仓库原有 `bun run build`。不要关闭 Windows 安全策略。重新在工作台设置连接自己的商汤 Token Plan，选择已确认套餐覆盖的真实模型；无需在聊天中粘贴密钥。新建独立测试工程，不使用原有真实项目。

1. 只读取：请列出当前项目文件、读取 index.html 并报告标题；确认执行过程实际出现工程读取，未写文件。
2. 创作：制作 10 秒知识科普开场“AI 做视频到底有多贵？”，标题入场、数字、字幕和转场；检查第 1/3/5/8 秒，修复发现的实际问题后导出 MP4。
3. 检查执行记录：真实 `run_hyperframes` lint、check、snapshot、render；截图输出和 MP4 存在于工作台 renders 目录，验证播放帧率/时长。用户可在本机渲染列表访问 MP4，PNG 保存在同目录。
4. 确认无额外计费或模型回退、真实 429 停止、取消后不提交、原项目完整。

## 测试与待验证

- `packages/studio-server/src/helpers/mohenNativeProjectCommands.test.ts` 包含现有 provider 无 Codex CLI、Windows registered-core 模拟、单次授权、拒绝任意命令/路径、版本冲突、实际原生 CLI 集成。
- 可选真实浏览器烟测：在有已安装 Chrome/Chromium 的环境设置 `MOHEN_QA_CHROME` 为绝对路径，再运行该测试。模型返回是受控的官方 Responses 结构，真实 HyperFrames 检查、截图和渲染会运行。没有真实账户推理或费用。
- 实际用户 Windows 商汤账号联调仍未执行；真实模型 tool calling 及其视觉能力、实际免费剩余额度以真实账户为准。不得据受控 fixture 声称生产验收。
- WorkBuddy 登录和隔离问题仍保持原来的不可发送状态，不是本分支任务。

### 10 秒真实原生验证证据

2027-01-01：受控 Responses 调用真实 `write_source → lint → 修正字体 → lint → check → snapshot → render`。第一次 lint 检出未声明字体；修正为本地字体后 lint 0 错误、1 条时间线密度提示；运行时、布局与 16 项对比度检查通过，实际抽查 1/3/5/8 秒，输出 H.264 MP4（10 秒，640×360，30 FPS，静音）。该证据是技术通路验证，不是实际商汤模型作品。
