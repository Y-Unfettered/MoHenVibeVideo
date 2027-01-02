# V22-LONG-C Windows 真机复验（PR #76 后续本地修正）

## 基线与隔离
- PR #76 Draft，head `fc8890772abc86a9e66afe209e660d4be70c29a8`、tree `11c37320e3d10a770a429d520ee1e026133384c7`，与 Linux 已验证的 `d14a78b` 内容完全一致。
- 在独立的 D:\MoHen-测试存档\MoHenVibeVideo-V22-QA 工作树安装已有 Bun 离线缓存（725 个锁定依赖，忽略 install scripts）。正式 D:\MoHenVibeVideo 仍在 main `1d4f8e59`。
- 构建 parsers、lint、share、core、engine、studio-server、player、producer、studio、inspector、cli，CLI 最终 build-copy 成功。初次 CLI 打包按错误顺序缺 Studio 和 Inspector 产物，补齐后通过，未更改构建脚本。
- 本机原生 Chrome Headless Shell 158；只测试合成工程，未启动真实模型请求。

## 测试结果及修正
- 远端原树 Windows 后端 7 个文件：136 通过、2 失败、5 跳过。失败一：Windows 目录枚举顺序不同，list_project 返回 index.html、SKILL.md。对返回列表进行确定性排序，不改变文件访问范围。失败二：Windows 普通账户文件符号链接创建 EPERM，改用目录 junction 验证真实外部重解析点逃逸仍拒绝；POSIX 保留真实文件 symlink。外部链接、硬链接及忙碌工程均实际验证保持拒绝。
- 两项本地修正后，同一 Windows 后端测试集 **138 通过、5 跳过、0 失败**，TypeScript 通过。注意：两项修正尚未加入远端 PR #76，等最终整合提交。
- Linux 复验同一批后端：139 通过、4 跳过、0 失败，TypeScript 通过；保留跨平台链接拒绝覆盖。
- Studio 定向 7 文件 **28 通过**，含真实 Vite adapter 的历史运行记录搬迁、新工程作用域与保留旧工程、跨窗口工作区同步、导入路径/长度保护。部分单测环境请求 localhost:3000 返回 ECONNREFUSED，但全部断言通过；未伪造模型或 UI 验收。

## 真实 UI 与产物
1. 实际 Vite 回环端口 5194 + Windows Chrome，用两段 6 秒合成项目、原根校准音轨、虚构两条对话；项目列表展示真实导入/导出入口。点击“导出工程”浏览器实际下载 `v22-migration-proof.mohen-project`（1,228,962 B），API 200；通过真实文件选择器导回，API 201；新工程 `v22-migration-proof-import-e20b106953d2`。
2. 原与新工程的 index.html、两个子合成、GSAP 运行库、WAV、mohen-workspace.json 的 SHA256 全部相同；测试用虚构 .env 标记不在工程包及导入目录内。原工程没有被覆盖。
3. 初次自动化读导入响应体失败（DevTools 未保留响应体，非导入失败），后续实际目录确认 201 和工程完整。并行打包导致 Vite 热更新/依赖优化时编辑器黑屏；停止自有测试服务、全部构建结束后强制重优化，两工程均成功进入真实剪辑器。工作台显示两个子合成、6 秒、正确红场预览、WAV 波形及“分段验收”的原对话。没有 JS pageerror；开发宿主可选接口 404（FFmpeg environment/open-in-desktop/未创建 .media manifest）在两个工程均出现，不能表述为所有网络请求成功。
4. 对导入工程运行新构建原生 CLI lint 3 个 HTML 0 错误/警告；check 2.5–4.5 秒实际浏览器通过，9 个范围内采样，5 张快照。渲染 H.264 640×360 / 30 fps / 60 帧，AAC 2.000s，文件 84,318 B，SHA256 **569e3f262db93ab7e5d1578afb8a49aeb1fcbbae49954a4f073d35205546704a**，与上一轮原工程范围 MP4 完全相同。证明真正迁移、合成、范围视频与音轨一致，而不是仅 API 模拟。
5. 两个真实浏览器窗口打开导入工程，输入不发送的测试草稿；磁盘 workspace 保存，另一窗口实时显示相同草稿，刷新依然恢复。未请求外部模型。
6. 截图、工程包、压缩/成片、对比结果均保存在 D:\MoHen-测试存档\V22-migration-proof。测试服务 5194 已关闭，用户正式应用、工程及主线均未修改。

## 自动化复测（12:12）
- `packages/studio/tests/e2e/mohen-project-roundtrip.mjs` 本机实际运行 exit 0。修正测试脚本原先错误地在 document 中查找 iframe（实际播放器在开放 Shadow DOM 内）。超时截图确认真实工程已打开、正确历史内容及预览 frame 已加载、没有 pageerror。最终改用真实鼠标点击、fresh page 和 Shadow DOM locator 后全链路通过。
- 新导入 ID `v22-migration-proof-import-a5d47a012451`，下载包 1,228,962 B、SHA256 `fabc34d062dbd5750a67a62f8574be5138a50edc26b091092e30847001995cb8`。6 个源文件/素材/工作区哈希相同；凭证测试标记排除；草稿落盘、另一窗口实时显示、刷新恢复均为 true。仅测试合成工程、不调用模型。
- 测试自有端口 5194 已停止并确认关闭。保留 `result.json` 和两张真实界面截图，未触及生产工程。

## 未完成
- P4 制作流程清单本地独立提交、A/B 分段交互和视觉检测尚未加入 #76。
- 真实长任务的模型执行与完整合并候选需后续联合验收；工程包目前明确 128 MiB / 4096 文件 MVP 上限，不能把大型工程迁移宣称无上限。
- 不直接合并 main；保留 #76 Draft。
