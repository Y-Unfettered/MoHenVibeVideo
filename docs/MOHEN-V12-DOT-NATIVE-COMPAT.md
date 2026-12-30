# MoHenVibeVideo V12 · dot 原生功能保护与兼容性审查

- 共同基线：V11 / `68be4656af6a9449c46212546aae5e8fbe6f7906`
- 独立分支：`feat/v12-dot-native-compat`；由 Codex 审查及合并。
- 范围：Dock 注册、布局、窗口菜单、面板重开与快捷键路由；没有改动公共 Shell/Header、视觉样式、依赖、AI 或渲染接口。

## 1. 原生功能入口盘点

状态含义：**接入** = 已从 V11 源码确认现有入口与原生组件连通；**修复** = 本分支恢复入口或交互，并有 Dock 自动化覆盖；**条件** = 依赖文件、选择、媒体或宿主环境；**待验** = 不能凭源码宣称运行正确。

| 功能 | 原生组件／用户入口 | V11 状态与 V12 处理 |
|---|---|---|
| 项目/组合管理 | Window → 项目；`CompositionsPanel`，选择组合、放入时间线、组合渲染 | 接入；修复关闭／重开及所在列 |
| 素材管理 | Window → 素材；`AssetsTab`，导入、删除、重命名、加入时间线；Ctrl/Cmd+K | 接入；修复关闭/隐藏/重开；宿主保留原生素材左栏 |
| 代码/文件树 | Window → 代码；`FileTree` / `SourceEditor`，新建、重命名、移动、复制、删除、编辑 | 接入；修复重开，未改文件操作 |
| 组件库 | Window → 组件；`BlocksTab`；添加、预览 | 接入；修复重开 |
| 画布预览 | Window → 预览；EditorShell 原生预览、选中元素、检查器、取帧 | 接入；修复与跨区标签停靠后的收起冲突 |
| 播放控制 | 预览播放栏、播放/暂停、逐帧、循环、静音、全屏、JKL | 接入；修复 Dock 控件按键与播放争抢；各媒体实际解码待验 |
| 时间线 | Window → 时间线；`TimelineToolbar`、轨道和剪辑编辑、缩放、适配、吸附、波纹、切分、节拍、缩略图 | 接入；恢复独立中心面板；未改剪辑数据模型 |
| 轨道／图层 | Window → 图层；`layers` 面板、时间线轨道；拖动与堆叠、分组/解除分组 | 接入；修复重开；复杂轨道编辑待验 |
| 关键帧 | 时间线工具栏、属性面板、关键帧钻石、自动记录、手势记录；需选择可编辑元素 | 条件接入；仅保护入口与快捷键归属；曲线数值待验 |
| 属性编辑 | Window → 属性；`propertyPanel`，字幕编辑模式切换 `CaptionPropertyPanel`，块参数 `BlockParamsPanel` | 接入；修复重开及跨区隐藏；各元素属性条件待验 |
| 文本编辑 | 选中文本、属性／源代码、画布编辑；原生文本样式控件 | 条件接入；未改文本编辑数据 |
| 字幕编辑 | 原生 `CaptionPropertyPanel` 受字幕编辑模式控制；MoHen 独立字幕面板始终注册并保留挂载 | 接入（两入口保留）；双语/自动重点等业务实现不在本次范围 |
| 音频 | 素材、时间线音轨、剪辑右键 Audio Gain、波形、音量表工具栏、静音/淡变 | 条件接入；需音频素材；实际设备播放待验 |
| 撤销/重做 | 时间线 `TimelineHistoryButtons`、原生快捷键 | 接入；未改历史业务逻辑 |
| 快捷键 | `studioKeyDefaults` / `studioShortcuts`；面板激活、箭头、Home/End、Shift 调节分隔线 | 修复：控制自身按键，不误触播放或普通编辑命令 |
| 渲染导出 | Header 导出、项目组合渲染、Window → 导出（RenderQueue） | 接入；依赖真实 FFmpeg/GPU/项目；本轮仅入口与测试，不宣称已渲染视频 |
| 变量 | Window → 变量 | 接入；需组合变量；修复重开 |
| 幻灯片 | Window → 幻灯片；`StudioRightPanels` 识别适用文件后打开 | 条件接入；默认布局不主动打开，与原生一致 |
| 动感模糊 | Window → 动感模糊 | 接入；修复重开；计算结果待验 |
| 辅助工具 | Header 取帧、检查器、主题、分享/桌面入口；侧栏 Lint；时间线工具选择 | 接入/条件；共享服务和桌面宿主需实际环境测试 |
| 窗口/面板 | Window 菜单、标签菜单、组关闭/最大化/分隔线/停靠 | **修复**：可见状态、隐藏重启、整个侧栏闭合后的恢复、混合组不误隐藏预览、键盘、保存/恢复 |
| MoHen AI 对话／上下文 | 左侧 AI 对话、项目对话持久化、附件/引用、运动锚点 | 保留所有 V11 组件和数据路径；MoHen 相关测试继续执行 |
| 嵌入式原生宿主 | 原生子集 Dock 与 EditorShell | 修复 Dock 子集注册、原生标题与素材列；EditorShell 无 FileManagerProvider 的 5 项失败需公共文件协调 |

## 2. 入口与兼容修复

1. 复用现有 Base UI Menu，Window 和组菜单统一依照当前显示状态。选未显示的项目直接激活（已关闭则重新添加）；选已显示项目关闭。已隐藏但已注册的标签不会被误关闭。Reset layout 保留。
2. 重开同区标签优先放回该区现有纯组；整列关闭时以预览为锚点恢复侧栏，预览/时间线保持各自组；跨区混合停靠不作为侧栏重建目标。
3. 激活时先恢复其他最大化组，再打开/显示目标；收起侧栏不会让预览或另一侧被错误隐藏，混合组切换到非该区标签。
4. 原生嵌入式宿主只注册要求的面板，资产仍在原生左栏且使用原生标题，不注入 MoHen 面板；主工作台继续保留 V11 中文标题、素材右栏和 AI 左栏。
5. 及时同步退出、打开、关闭、隐藏、最大化后的状态；项目布局通过防抖及卸载前最后一次序列化保存。保留预览、时间线、MoHen 字幕的 keepMounted 规则。
6. Dock 控件的键盘（Tab/方向键/分隔线/弹出菜单）不误触全局播放/编辑普通按键；原快捷键 map 和修饰键不改变。

## 3. V11 失败分类与测试

基线原命令确认 102 项：84 通过、18 失败。
- 4 项 `dockAccessibility`：V11 标签顺序和嵌套布局变动造成旧位置/宽度断言。继续验证原步长、总宽度、焦点、回绕、Home/End 与修饰键。
- 6 项 `Dock`：4 项主工作台旧布局／未等待状态断言，2 项原生宿主真实回归（资产位置及重开）。加入隐藏、关闭、恢复、混合停靠、保存及子集回归测试。
- 7 项 `DockTabs`：标签顺序/语言与位置变更导致旧断言；依然严格检查选中图标、关闭单个标签、位移与手动滚动行为。
- 1 项 `StudioHeader.dom`：原生品牌断言 HyperFrames 与 V11 MoHen Studio 不一致；未在本分支修改，待协调。
- 额外范围 5 项 `EditorShell` 宿主测试：MohenPanel 在无 FileManagerProvider 宿主中挂载引发真实异常。建议 Codex 在公共 EditorShell.tsx 加条件，保持主工作台行为原样。本分支不越权修改。
- 上述 18 中未见能确认是独立 HyperFrames 上游遗留缺陷的证据；真实回归/断言失配按上面区分。

第一次修复后原命令及 5 个新增测试：107 项，106 通过，1 失败（上述独立品牌断言）；未删测试、未 skip 或改弱测试含义。最终复测以 PR 测试摘要为准。

## 4. 修改文件

全部位于 `packages/studio/src/`：
- `components/dock/Dock.tsx`：控制器、Window 菜单、持久化。
- `components/dock/DockStripActions.tsx`：组菜单。
- `components/dock/panelRegistry.ts`：原生宿主与 MoHen 注册区分。
- `components/dock/dockLayout.ts`：初始布局、余量、子集。
- `components/dock/dockLayoutStore.ts`：激活、区切换、菜单状态。
- `components/dock/dockAccessibility.ts`：键盘所有权。
- `components/dock/Dock.test.tsx`、`DockTabs.test.tsx`、`dockAccessibility.test.ts`：基线断言适配、回归覆盖。
- `hooks/appHotkeysDispatch.ts`、`player/lib/playbackShortcuts.ts`：相关快捷键冲突隔离。
- 本审查文档。

## 5. 已知问题与后续建议

- 两个公共区域已提前报告：EditorShell.tsx 嵌入宿主条件挂载、StudioHeader 品牌测试协调。
- 无新增第三方依赖、不重构 UI。浮动独立窗口仍按原生设置禁用，现有拖动停靠与分隔线缩放保留；不将浏览器弹窗等同于原生 Dock。
- 建议统一审查后用真实素材做完整编辑、实际渲染/FFmpeg 导出、媒体设备及平台的端到端验收。
- 本分支只提交 PR，不自行合并。

## 6. 实际操作证据与扩展测试

- 真实 Chromium，1440×900，实际 Vite 工作台，项目“工作流该瘦身了 · V10”（演示项目标题，不是代码版本号）。
- 首次 Vite 冷启动导航超时；延长等待后的同一套浏览器测试全部通过。Window 菜单显示 14 个面板；菜单激活素材、关闭素材后再次打开、Ctrl+K 聚焦素材搜索、Reset layout 恢复 AI 对话/预览/时间线/属性。
- TypeScript：`tsc -p packages/studio/tsconfig.json --noEmit` 退出码 0；`git diff --check` 通过。
- 扩展 160 项（含原 102 项、7 个新用例、播放快捷键、快捷键配置与右侧面板测试）：158 通过、品牌断言 1 项失败、Window 隐藏恢复用例并发测试中 1 项超时。单独重跑完整 `Dock.test.tsx` 27/27 通过，未放宽超时阈值，也未删除或跳过用例。真实浏览器的 Window 操作亦通过。品牌问题仍由统筹方处理。

最终复测（原 102 项测试 + 7 项新增回归测试，限制并发）：109 项中 108 通过、1 项品牌断言失败。本轮不变更测试标准。

按 V12 交付规范，验收截图及操作记录直接上传到 GitHub PR 评论，不进入工作台源码或仓库验收图片文件。

- [V11 修改前、V12 修改后、素材搜索与恢复布局的四张真实截图](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/4#issuecomment-8225055693)
- 动态操作证明请见 [PR #4 验收评论](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/4)。
