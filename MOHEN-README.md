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
脚本在本目录操作，不覆盖已有项目中的示例文件。

## 开发入口

- `packages/studio/src/mohen/`：首页、AI 对话、字幕、预设、录屏入口和 V10 样式。
- `packages/studio/src/components/`、`packages/studio/src/player/`：原生编辑工作台、播放与时间线。
- `packages/studio-server/`：本地项目 API。
- `packages/core/`、`packages/engine/`、`packages/producer/`：原生 HyperFrames 核心与渲染。
- `mohen-demos/`：两个原始示例工程；安装时复制到运行目录。
- `MOHEN-UPSTREAM-DIFF.patch`：仅供查看修改差异，不能再次应用。
- `README.md`：保留上游说明；`LICENSE`：上游 Apache-2.0 许可。

上游基线 commit d0472870e7be9813b95e80baaecff6f37f725693。为源码交付而不附带依赖、上游音视频素材、生成的目录、测试输出和上游发布工作流；具体省略路径见 MOHEN-OMITTED-UPSTREAM-FILES.txt。运行源码与自定义示例均包含。上游完整回归测试可能需要另行恢复其原始测试素材。AI 的真实执行、翻译与第三方模型接入、剪映工程导出和录屏实机验证仍是后续工作。Windows 全新安装尚未实测。
