# MoHen Studio · 2027-01-01 夜间收尾、原生功能回归与主题验收报告

> 验收口径：真实执行过才写通过；模拟 Agent 回归、Linux Chromium 实测、Windows 真机实测分别列示。未验证或受环境/授权限制的能力不宣称完成。

## 1. 任务与版本

- 用户于 2027-01-01 03:02（UTC+8）授权：收尾现有工作、失败自行处理再测试、通过后合并，修复主题/项目加载闪白，三人分块回归 HyperFrames 原生功能，汇总报告。
- 原始主线：f9201aeb7c91492698b899453c20f341a8348a68；统一验收起点：PR #70 aac55b8a75f99dfb29fdfd57adbd3d9b7f6be9c9。
- 整合目标：[PR #70](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/70)，已将草稿目标改为 main。#63、#68、#69、#62 较早版本的真实提交均在 #70 祖先历史中，不能再把旧分支整个覆盖上来。#62 最新独立尾部提交的审批轮询、绑定保护已被 #70 更完整实现，唯一仍需迁移的“WorkBuddy 尚未通过执行验证却显示可使用”已修复并复测。
- 禁止合并常驻协作通道 [PR #8](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/8)；不强推，不覆盖用户本地未提交修改，不接触用户真实项目和凭证。
- 夜间候选源码树：`38ee09024add97ebeae56e6ac7c8e9dee6f894b1`（远端源代码 head `89469ebec941406e929c45320e7bbc8bd1acbdc8`，与本地候选真实 Git tree 完全相同）。最终发布状态：已完成主线候选源码核验；本报告及证据随 #70 的最终合并候选提交，实际合并状态和 merge SHA 以 [PR #70](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/70) 为准。合并前必须再次核对 Git 树并确认 main 未发生未审查变动。

## 2. 协作分工与回执

通过独立账号 MoHenStudioDot 在 [#8 发布夜间验收任务](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/8#issuecomment-8262982549)。

| 人员 | 责任范围 | 实际交付/状态 |
|---|---|---|
| Muse（@muse-liming-dev） | QA-A：画布、时间线、快捷键、属性、字幕、关键帧、轨道、撤销重做、菜单以及浏览器交互 | 已派发任务并 [一次跟进状态](https://github.com/Y-Unfettered/MoHenVibeVideo/pull/8#issuecomment-8264156828)。截至 04:17 未收到夜间 ACK/DONE 或新的独立测试报告；先前 #62 的有效成果仍纳入整合。 |
| MuseAiDot（@MuseAiDot） | QA-B：项目持久化、素材/字体/媒体、合成、预览、历史、原生 CLI 和渲染/导出 | 截至 04:17 未收到夜间任务 ACK/DONE 或新的独立测试报告；原 #63 后端贡献是 #70 的真实祖先，保留其历史。 |
| Dot | 协调、分支整合、公共 Agent 执行策略、主题、全量回归、重测及发布 | 已按两组范围安排独立内部回归，并逐一核对失败原因、修改和实测结果。 |

说明：内部回归线程是 Dot 的工作，**不是两位外部同事的独立回执**。如果外部同事尚未提交报告，不能写成三人均已完成；已通过测试的成果不必因其未回执而停止，但仍须满足最终合并门槛。

## 3. 产品侧调整

### 3.1 主题和进入项目的闪白

**根因**：此前 HyperFrames 的原生 paper/light 主题在根元素、首帧、加载页、portal 和桌面窗口背景中先出现，MoHen 深色样式主要在工作台挂载后覆盖，且许多颜色散落在各组件中，部分区域在主题切换时采用不同的变量。

**处理**：
- HTML 首帧即声明 MoHen 深色，不等待 React 挂载；首页、项目连接/加载、编辑器、原生控件、设置浮层和桌面背景使用统一根主题。
- 保留原生 HyperFrames 独立宿主的主题设置，不覆盖旧用户偏好；MoHen 当前采用完整统一的深色工作台，设置中明确展示，而非提供只改变部分控件的伪浅色切换。
- 保留原有主背景 #111316、强调 #edac7c、原有视频画面的颜色和字幕内容。将 17 份样式中 1063 处既有色值集中为 620 个去重色板值；不近似替换，不重画 UI，不把工作台颜色写进合成 HTML。
- 侧栏工程菜单和所有项目菜单统一复用 HyperFrames 原生菜单定义，实测背景、边框、圆角、阴影、内外边距一致。
- 修复样式门禁遗漏独立 CSS 入口的问题：检验真正被应用引用的样式，新增 MoHen 错拼类名回归，未放宽原有 223 个颜色字面量预算。项目字幕 sRGB 色值和 60% 半透明背景不变。
- 稳定项目列表异步刷新/卸载的 generation 取消回调，避免过期响应覆盖新状态；六份 CSS 仅进行格式规范化，解析 CSS AST（数值、属性选择器等规范化）前后完全同义。

**实测**：
- 旧浅色偏好、旧深色偏好、从未设置的用户，1440×900 Chromium：人为延迟主应用和项目请求，多次测试冷启动、首页、项目连接、编辑器、设置、切换第二项目，根色均保持 #111316。首轮三个分组 21 个状态均验收。
- 二次色板专项前后首页 Hero 343,125 个像素逐像素相同，吉祥物区域 10,450 像素同样相同；菜单实际计算样式 rgb(25,28,32) / rgb(60,66,74) / 6px 圆角，门禁 77/77、追加字幕数据回归 6/6。该轮最后一次第二工程连接释放后等编辑器超时 90s，未计通过；随后另行用两个完整轻量测试工程做最终真实 Chromium 158 验收，两个工程均进入、实际预览内容均加载（见下）。
- 结论：解决的是“加载时闪白”和颜色/控件样式不一致。网络、工程编译或大素材导致的加载等待仍可能存在，不能承诺整个工作台永远无需加载。最终 Windows Electron 视觉验证仍需本机。

### 3.2 Agent 接入与共用规则

- 当前三个适配器 Codex、SenseNova、WorkBuddy 使用同一任务上下文、真实 Skill、取消、工程边界、历史及进展检查。新增厂商不应再复制一套规则；未来豆包、Claude Code、OpenCode 等只需适配登录/模型目录/协议和真实能力。详见 [Agent 创作执行规范](../../mohen-agent-execution-policy.md)。
- 无固定任务总 10 轮、固定工具数、固定任务总时长之类的人为终止。只要有效推进，持续执行直到完成、用户停止、真实服务故障或合法安全边界。对于同一无进展操作反复重试，仍停止，避免无限消耗；HTTP 429 不自动切换收费模型。
- 官方 HyperFrames SKILL.md 每次任务实际读取，参考资料按需读取；视频创作不调用开发流程 dev-workflow，不将创作任务误当软件开发项目。一个尚未注册供应商名称的适配器合同测试实际执行 140 次受控动作成功。
- WorkBuddy 独立微信登录及真实模型目录先前已在 Windows 验证。先前 GLM-5.3-Flash 的真实结构化请求曾驱动 MoHen 工程修改与 lint；这不等于原生 ACP 全工具可用，也不等于完成一条真实视频。未验证的原生执行隔离保持关闭；已认证但不可发送的状态不再误导。
- SenseNova 用独立工程工具读取/修改、调用 HyperFrames；Markdown 回复、密钥本地持久化、模型目录及限流/审批继续保留。真实账号此前用户已通信验证，本轮没有调用用户 API 或消费模型额度。
- 已有消息复制/编辑、输入框右键/Enter 发送、Shift+Enter 换行、滚动跟随、交互记录、审批状态等本轮由统一候选保留并纳入前后端回归。

## 4. 原生能力验收矩阵

| 原生功能范围 | 本轮证据 | 结论 |
|---|---|---|
| 项目列表/创建、打开、持久化、独立对话与素材，嵌套合成、工程路径校验 | 服务端全量 189 文件、3154 PASS、9 SKIP；受控真实工程工具 16/16 | PASS（Linux 云端）；Windows 真实回收站/资源管理器待验 |
| 素材、字体、媒体识别、元数据、全局资产、历史保留 | 资产存储与媒体 23/23；回归覆盖本地字体、远程字体的模拟传输、HDR cICP、AAC/FLAC、时长元数据 | PASS（合成测试；不代表全部用户素材） |
| 原生播放、暂停、seek、播放时钟、音视频像素、长剪辑 | Player 28 文件 762/762；Studio 真实浏览器 32 文件 276 项，初始 270/6，恢复缺失测试媒体后专项7/7，最终完整 Chrome158 浏览器 276/276 | PASS（被测语义）；物理系统音频设备未验 |
| 时间线、拖拽、轨道、多选/框选、关键帧、时间码、布局 | 38px 行高、145px 标签宽、32px gutter 符合经批准布局；专项 5 文件 88/88；原生浏览器实测 timeline/tween/seek | PASS；生产交互未用旧 48px 尺寸覆盖 |
| 画布选择/hover、移动/缩放、位置/尺寸、文本/属性、文本样式、合成预览 | 实际 Chrome 原生 browser suite，sealed/unsealed preview、CSS computed styles、overlay transform、inline text、GSAP marker/snapshot | PASS（自动化实测） |
| 字幕、文本高亮、设计、菜单、快捷键、撤销重做、生成记录 | Studio 单测/浏览器回归、主题与字幕数据专项 | PASS（Linux 自动化）；Windows IME、真实剪贴板手工验收待做 |
| 原生检查、截图、渲染、MP4、音频合成 | 真实临时 GSAP 工程 640×360、4 秒、双轨，执行 lint/check/snapshot/render exit 0，1/2/3 秒截图并导出真实 MP4；FFmpeg 8.0.1分块音频 9/9 | PASS；不是用户真实模型根据视频画面自改后的成片 |
| Motion blur/转场/Shader | Chrome 158 真实 capture/differential/pixels/liveness 回归：217 项首次216通过、1项资源时序复测恢复，单文件16/16；最终完整 Engine 浏览器26文件285/285；shader-transitions 69/69 | PASS（合成画面；原生已知边界仍在） |
| 桌面壳、录制控制、右键/窗口策略 | Node 桌面19/19；构建成功 | 受控 PASS；Windows Electron 真机窗口、录屏授权/文件保存需实际验收 |
| 网络/工程安全、停止、审批 | 服务端回归及 engine project-only HTTP/CONNECT/FFmpeg/ffprobe 两组47/47；实际原生渲染 | PASS（本地受控网络/工程边界），真实非回环接口枚举和操作系统网络隔离另列限制 |
| Inspector、Lint、解析器、分享数据协议 | Inspector 87/87；Lint 1445/1445；Parser 全量1693 PASS（其中首次性能超时专项 29/29 恢复）；Share 216/216 | PASS（被测代码）；外部分享/真实服务未调用 |

## 5. 测试结果和失败处理

最终记录如下。按各独立包的自动化用例计算，累计 **32,488 项通过**（其中 Parser 最初一项资源时序失败在单独及最终全量复测恢复）；不重复将重测及专项计入此总数，不将26项跳过、19项 TODO 计为通过。

| 测试套件 | 最终验证 | 状态 |
|---|---:|---|
| Core | 367/367 文件；7,669 PASS，2 SKIP | 通过（全量复测） |
| Studio-server | 189/189 文件；3,154 PASS，9 SKIP | 通过（全量复测） |
| Studio 单测 | 921 PASS 文件 / 1 SKIP 文件；10,367 PASS，1 SKIP，16 TODO | 通过（全量复测） |
| Studio 真实 Chromium | 32/32 文件；276/276 | 通过（完整浏览器复测） |
| Engine 单测 | 211 PASS 文件 / 1 SKIP 文件；3,645 PASS，8 SKIP | 通过（全量复测；环境条件跳过明确说明） |
| Engine 真实 Chromium | 26/26 文件；285/285 | 通过（完整浏览器复测） |
| Player | 28/28 文件；762/762 | 通过 |
| Producer Vitest 离线单元 | 133/133 文件；1,740 PASS，1 SKIP | 通过 |
| Producer Bun 离线单元 | 55/55 独立隔离文件；1,061/1,061 | 通过（同一官方分类及 preload） |
| Lint | 36/36 文件；1,445/1,445 | 通过 |
| Parsers | 67/67 文件；1,693 PASS，5 SKIP，3 TODO | 通过（最终全量及性能专项） |
| Inspector | 15/15 文件；87/87 | 通过 |
| Shader transitions | 7/7 文件；69/69 | 通过 |
| Share 单元 | 216/216 | 通过；未发起真实外部分享 |
| Electron 桌面策略 | 19/19 | 通过（Node）；不冒充 Windows UI |
| Native 本地真实工程专项（与上表有重复，单列证据） | 16/16（Chrome158 + FFmpeg8.0.1），实际 lint/check/snapshot/render、原文件修改 | 通过，实际输出 MP4；未调用真实模型 |
| 主题完整真实 UI 终验（与上表有重复，单列证据） | 旧浅色偏好 → 首页 → 真实加载 A/预览 A → 返回首页 → 真实加载 B/预览 B，根色一致，页面 JS 错误0 | 通过 |
| 发布质量门禁 | 16 个分包构建；前后端 tsc；97源文件 lint 0错0警告；115文件格式；git diff/密钥/追踪产物检查 | 通过 |

**环境**：Linux 云端，Bun 1.4.4、Node 22.24.0、官方 CI 固定 Chrome for Testing Headless Shell 158.0.8127.88、FFmpeg n8.0.1-66-g27b8d1a017（按仓库固定 SHA256 核验）。测试不启用真实模型账号、不使用用户 API 密钥；离线 unit test 仅使用模拟/本地合成输入。生产代码没有修改用户 VPN/代理配置。

**主要复验命令**（在各包目录执行，使用上述 CI 版本和本机有效、私有缓存目录）：

```text
# packages/core
bun x vitest run --maxWorkers 2
# packages/studio-server
bun x vitest run --maxWorkers 2
# packages/studio
bun x vitest run --project unit --maxWorkers 2
bun x vitest run --project browser --maxWorkers 1
# packages/engine
bun x vitest run --project unit --maxWorkers 2
bun x vitest run --project browser --maxWorkers 1
# packages/producer
bun run test:unit
# packages/player、parsers、lint、share、inspector、shader-transitions
bun run test
# 仓库根
bun run test:desktop
bun run --filter @hyperframes/studio typecheck
bun run --filter @hyperframes/studio-server typecheck
```

原生实测：设置 MOHEN_QA_CHROME 为已验证的浏览器可执行文件，在 packages/studio-server 执行 src/helpers/mohenNativeProjectCommands.test.ts。该用例明确用受控模型响应触发真实本地 CLI，不会发请求给用户模型服务。

原则：不把各轮重复跑过的同一 case 加总假装为不同测试，不把 SKIP 或 TODO 写成 PASS。资源、原生系统接口、缺失夹具和真正的产品回归分别记录。

- **真实产品 bug**：全局素材 Windows 长路径 staging 使用裸 mkdtemp 创建深路径。改为复用原生 createStagingDir，保留事务发布与并发防覆盖；存储/媒体专项23/23。引擎文件服务器在操作系统禁止枚举网络接口时，原 wildcard Host 校验对不可信名称抛错返回500；改为 fail-closed 的 403，保留 loopback 和显式绑定，真实本地请求与受控机器地址/EPERM 回归通过。
- **原生时间线测试 fixture**：旧上游测试固定 48px 行和 232px 标签，MoHen 批准的新尺寸早已是38/145，导致模拟鼠标位置错位和测试卸载错误；同步夹具几何，并保留原拖拽、多选、插入、取消及虚拟化行为断言。88/88。
- **遗漏的真实测试输入**：原导入有遗漏列表。补齐五个不含用户素材的合成小媒体（440 Hz 非音乐正弦12秒、红/蓝4秒、绿2秒、纯黑600秒）与可复现生成器；补齐上游脚本生成的3KB HDR梯度、四秒FLAC及修改时长元数据的副本、静音/噪声raw AAC。HDR小梯度单路径不走 LFS，其他原有大媒体 LFS 规则未变；未恢复不明来源的大文件。移除分片计划中一个早已从导入中遗漏且本来排除的条目，不把它称作通过；同款字体直接引用已跟踪 Geist TTF。原语义断言不删除。
- **测试环境确定性**：历史保留测试原有高盘空间情景明确设置夹具，不改变生产清理阈值；Origin Guard 模拟存在非回环地址和接口枚举 EPERM 后拒绝；PATH 安全测试设置确定独立 HOME，避免云端保护性 .git 文件夹使 /tmp 被误当同一个项目；浏览器管理器4个缓存测试也明确独立 fixture cache，140/140 通过。Node 更新版本默认环境 HTTP 代理会绕过 DNS 测试 guard，单测 lane 明确关闭 Node 环境代理（仅测试进程，不修改生产代理和 VPN 配置）。
- **资源/版本差异**：首次云盘满、默认 cache 只读、没有正确 Bun、旧 Chromium 缺 capture blur API；恢复官方 Bun1.4.4 / CI Node22.24.0 / Chrome158.0.8127.88 / FFmpeg pinned 8.0.1。预览/编译超时在低并发专项重测，未简单提高断言阈值；旧 FFmpeg7.1 在分块 AAC 解码失败，而官方 CI 8.0.1 同一测试9/9。
- **构建**：16个分包的实际产物均构建。最终 Studio 与 Engine 变更后再构建，均退出0。core/producer/CLI 的官方 tsx CLI 在云环境尝试 Unix IPC 被拒，采用同一个 TSX 支持的 Node import loader 调用原构建脚本，保留实际 TSC、Bundler、DTS 和 copy/manifest，不跳过生成；Studio 完整 Vite+tsup 构建。前后端类型检查、相对原 main 的97个变更源文件 oxlint（0警告0错误）、115个变更文件 oxfmt、Git diff --check、提交密钥和跟踪构建物检查全部通过。

## 6. 尚未通过/不在本轮真实验收范围

- Windows 真实桌面应用、系统回收站/资源管理器、录屏源/系统音频设备、IME 和不同 DPI，需本机实测。不将 Node 策略测试冒充真机。
- 真实 Codex/SenseNova/WorkBuddy 连续完成完整用户长视频、画面检查、自动修正并导出；本轮未调用真实用户模型额度。真实 WorkBuddy 先前仍有 Windows 300秒导出超时记录。
- 上游完整回归渲染集含大媒体、外部云服务及原始导入遗漏内容，不等同本轮合成样例的本地真实导出。CLI 全量曾被安全审查阻止（可能访问真实 HeyGen API）；未继续、未列为通过，需要真实外部账户测试时应先单独获得授权。
- Engine 真实网卡枚举非回环访问、Unix Socket 等云环境限制：Engine 最终 unit 全量 211 文件通过、1 文件因默认条件跳过，3645 PASS / 8 SKIP / 0 FAIL / 0 unhandled。8个跳过中，四个是三项需要真实非回环 IPv4 接口的实机条件测试、一项 Unix domain socket 测试；实际环境返回 EPERM，测试只在明确不支持时标为 SKIP，支持时保留原断言。实际 loopback 与模拟合法 Host/枚举 EPERM 拒绝另行通过30 PASS（其中4 SKIP），并且最终真实浏览器26文件285/285，包含 WebRTC UDP/TCP 守护11/11。。原生接口/生产实现未被更改或弱化以制造绿色测试。
- 主题第一轮切换完成、第二轮色板最后一次连接释放后 90s 等待超时仍留记录；终验在官方 Chrome158 上以旧浅色偏好，从首页依次打开两个临时4秒工程 A/B，两个项目的连接加载背景、编辑器根背景均为 #111316，实际预览 DOM 分别显示 Theme QA A/B、暖白视频画面 #FCF3E1，旧偏好仍为 light，页面 JS 错误0。补充 QA 脚本曾把名为 thumbnailPageLifecycle.ts 的源代码模块误当成缩略图请求中止，修正为仅排除8个无关旧测试工程的缩略图 API 后复测退出0；这是测试脚本误报，不是把产品功能隐藏。开发预览仍有可选环境/打开桌面 API 404 与空项目 .media 清单 404，不阻止真实工程进入。。实测截图及已通过的 CSS 证据不能单独证明任何大型真实工程的加载性能。

## 7. 最终发布与本机更新

发布前：已确认远端源码 tree 与本地测试候选完全一致，报告提交只增加本文件和真实测试截图。用户已授权通过测试后正常合并。

Windows 本机更新：保存正在编辑的工程并退出桌面工作台，检查当前 Git 状态；在无已跟踪未提交改动时切换 main 并快进拉取，不使用 reset --hard 或强推。

```powershell
cd D:\MoHenVibeVideo
git status
git switch main
git pull --ff-only origin main
bun run --filter "@hyperframes/studio-server" build
bun run studio:desktop:agent
```

商汤凭据按 Windows 本地安全存储设计保留，拉取源码不提交或覆盖 API 密钥。若 git status 有已跟踪改动或切换报错，保留本地文件、不要强行覆盖。

建议本机一次使用单独临时工程复核：启动/进入项目无闪白 → 新建聊天 → 分别使用实际已授权的 Agent 读工程和提交合理修改 → 连续编辑、停止 → 预览指定时点 → 导出 10 秒测试 MP4。暂不在真实项目上进行破坏性或付费测试。

## 8. 实测画面

### 最终真实第二工程加载（旧浅色偏好）

![第二工程连接加载为统一深色](loading-dark.png)

### 最终真实第二工程已进入编辑器，视频仍为暖白背景

![最终第二工程实际加载的原生预览与时间线](editor-final-b.png)

### 两个统一菜单的浏览器实测

![侧栏项目菜单](sidebar-menu.png)

![全部项目菜单](all-projects-menu.png)

### 首轮已加载示例工程与工作台设置

![首轮已加载示例工程设置](editor-settings-first-round.png)

以上为云端真实 Chromium、合成或既有测试工程截图，不是用户 Windows Electron 真机截图，不是原型图。
