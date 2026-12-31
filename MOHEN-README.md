# MoHen Studio · 完整工作台源码

这是已经应用 MoHen V10 工作台修改的 HyperFrames v0.10.15 单仓源码，包含 React 前端、Studio API、渲染引擎、播放器、字幕模块、时间线、CLI 和两个示例工程。**不是补丁版，不必再次 clone 或 apply patch。**

## Windows 本地启动

需要 Node.js、Bun、FFmpeg，以及 Chrome/Chromium。（依赖需要安装，源码包没有 node_modules。）
在此目录打开 PowerShell：

```powershell
.\setup-mohen.ps1
bun run studio
```

如果 PowerShell 阻止本地脚本，可在当前进程临时执行：
```powershell
powershell -ExecutionPolicy Bypass -File .\setup-mohen.ps1
bun run studio
```

macOS/Linux: `bash setup-mohen.sh`，然后 `bun run studio`。
浏览器打开终端显示的地址，进入 MoHen Studio。默认通过本机回环地址提供服务。
默认安装不会自动创建示例项目：全新安装时项目列表为空，可以直接点击“新建项目”，制作自己的第一条视频。已有项目保持原样，安装、更新和启动都不会自动删除、迁移或覆盖任何已有工程。

如果确实需要原始示例做开发或验收，可以显式选择安装示例：

```powershell
.\setup-mohen.ps1 -WithDemos
```

macOS/Linux: `bash setup-mohen.sh --with-demos`。仅复制不存在的示例目录，任何已有同名工程都原样保留。

之前版本已安装的两个示例可能仍出现在项目列表中（“原生编辑验证”、“工作流该瘦身了 · V10”）。它们是 `packages/studio/data/projects/mohen-demo` 和 `packages/studio/data/projects/mohen-v10-visual-reference`，并不由 Git 跟踪。若确认不要这些工程，请先将这两个**完整目录**备份/移出 `packages/studio/data/projects/` 之外，再刷新工作台。备份保留其本地素材、对话文件以及编辑数据；不要删除其他项目或全局素材。新版正常安装不会再次复制这两个目录。

安装器回归测试：`node --test scripts/mohen-setup.test.mjs`（在临时目录运行，不接触实际项目）。

## 对话与项目上下文（V11）

- 每个项目的对话、草稿、素材引用、A/B 运动锚点和已记录指令自动保存到项目目录下的 `mohen-workspace.json`。复制项目文件夹时请保留该文件；换浏览器后可从项目恢复。
- 每条记录附带实际所选合成路径与时间。新建或切换对话不清空其他对话的草稿。
- “复制请求”默认输出当前未发送的指令（没有草稿时使用最后一条已记录指令），加上当前对话最近 5 条历史，不带其他对话内容。输出为 `mohen.native.ai-context.v2` JSON；当前仍是人工交给 Codex 等代理的请求，未调用外部模型。
- 对话落盘时使用原生 Studio 的文件版本校验。遇到冲突或文件写入失败时保留浏览器缓存，可点击“导出本地对话备份”，不会自动覆盖磁盘。
- V11 在云端通过真实浏览器验证：两个独立对话、切换草稿、录入指令、项目 JSON 文件落盘、全新浏览器恢复；同时通过前端与 Studio API 回归测试。

## 开发入口

- `packages/studio/src/mohen/`：首页、AI 对话、字幕、预设、录屏入口和 V10 样式。
- `packages/studio/src/components/`、`packages/studio/src/player/`：原生编辑工作台、播放与时间线。
- `packages/studio-server/`：本地项目 API。
- `packages/core/`、`packages/engine/`、`packages/producer/`：原生 HyperFrames 核心与渲染。
- `mohen-demos/`：两个原始示例工程与测试素材；默认不复制到运行目录，可通过显式选项导入。
- `MOHEN-UPSTREAM-DIFF.patch`：仅供查看修改差异，不能再次应用。
- `README.md`：保留上游说明；`LICENSE`：上游 Apache-2.0 许可。

上游基线 commit d0472870e7be9813b95e80baaecff6f37f725693。为源码交付而不附带依赖、上游音视频素材、生成的目录、测试输出和上游发布工作流；具体省略路径见 MOHEN-OMITTED-UPSTREAM-FILES.txt。运行源码与自定义示例均包含。上游完整回归测试可能需要另行恢复其原始测试素材。AI 的真实执行、翻译与第三方模型接入、剪映工程导出和录屏实机验证仍是后续工作。Windows 初次安装已由项目使用者确认正常启动；新功能仍需在 Windows 环境实测。
