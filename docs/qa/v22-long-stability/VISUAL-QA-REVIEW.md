# V22-LONG-B 真机原生截图质检（#77 9abf559）

- 独立复核 B 修订版真实提交 9abf559，lint Vitest 2 文件 26/26，lint TypeScript 通过。仓库证据实际用 ffmpeg 解码 3 张 PNG：损坏 3s 纯色 1 error、exit1，修复后 0 findings、exit0。
- 真机测试使用已有 Windows 隔离仓库 #76 + B 9abf559 的 helper 与脚本。将既有六秒两子合成合成测试工程复制为 `D:\MoHen-测试存档\V22-native-visual-qa-proof\broken` 和 `fixed`，不触及用户正式项目。第二幕故意删除所有可见内容，仅保留蓝色背景、三秒子合成和时间线；音轨为原测试校准噪声，不调用模型。
- 初次误选旧 Puppeteer 155 缓存导致 Chrome 0xC000007B；HyperFrames 本身已安装和验证的 Headless Shell 158 真实通过。第一次注入 CSS visibility:hidden 被原生 clip 生命周期恢复显示（真实截图仍有图案及文字）；明确删除第二幕内容后再测，避免伪造错误或误称 helper 漏检。

| 实测 | Native check | 真正的截图 | 独立 B helper 通过截图实际分析 | 结果 |
|---|---|---|---|---|
| 损坏 B 区间 3.1–5.9s | exit0, browserSkipped=false | 5 张、真实采样 3.256/3.878/4.5/5.122/5.744 | 5 个 solid-frame 错误 | exit1 |
| 修复 B 区间 3.1–5.9s | exit0, browserSkipped=false | 同上 5 张 | 0 findings | exit0 |
| 同一损坏工程，仅查看 A 区间 0.1–2.9s | exit0, browserSkipped=false | 5 张、0.256/0.878/1.5/2.122/2.744 | 0 findings | exit0 |

实测表明原生 check 未检测到的纯色缺陷可以通过新增像素质检发现，而且局部检查不会把区间外的缺陷误归为本段。独立脚本解析快照文件名取一位小数（3.3/3.9/4.5/5.1/5.7），原生接线需用 report.snapshots.times 的精确全局时码，不能把文件名当成精确采样时刻。全链路尚待 B 的 CLI opt-in 接线；Dot 已在本地候选实现 native 视觉质检报告的独立失败门控与安全证据引用，测试 34 通过、2 跳过，server tsc 通过。CLI 接线完成后复验单次 check 自动返回视觉失败和证据（这次是原生 check + 视觉脚本两步，不宣称已接入正式 Agent）。

## 12:46 单次原生 Agent 工具检查，真实通过

B 提交原生 CLI opt-in `--visual-qa`（#77 fb8896c）。与 C 的 `--range` 协调合并后，CLI 3 文件 320/320，lint 构建、inspector 构建后 CLI TypeScript 通过；服务端门控 34 PASS / 2 skip。新增修正：Windows 快照路径正规化为安全相对路径；缺失任意采样不能通过；精确全局秒数和可用证据图片别名绑定。Windows 原测试三处普通账户 symlink EPERM（非视觉功能），在真实 Windows 改为目录 junction 测试私有路径/项目外路径和缓存安全，POSIX 保留原始 file/dir symlink 检验，真机复测 319 PASS / 1 skip（Windows 跳过 POSIX pipe）。

实际执行 `createProjectTools(... createNativeProjectRunner(...))` 的 `run_hyperframes` / `check_range`，非直接脚本或 mock，三种场景：
- 坏第二幕 3.1–5.9：exitCode=1、actualNativeExecution=true、5 错、5 张经项目校验的真实 PNG 别名；报告准确时码 3.256/3.878/4.5/5.122/5.744，非四舍五入。每个 finding.evidencePath 与 images 名单一一对应。
- 修复第二幕 3.1–5.9：exitCode=0、actualNativeExecution=true、5 真实帧、0 findings。
- 同一个坏工程仅检查第一幕 0.1–2.9：exitCode=0、5 真实帧、0 findings，区间外错误不污染局部验收。

实际结构化输出收录 `native-agent-result.json`（证据名为测试专用不含本机路径）；真机回归脚本 `packages/studio-server/scripts/qa-mohen-visual-range.mjs`。未调用真实模型、未验证模型逐帧看图，当前工具给模型结构化客观检测信息及截图别名。实际绘制和修改仍由 Agent/人决定，不能将此当作主观审美评分。
