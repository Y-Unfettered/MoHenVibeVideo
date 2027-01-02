# V22-LONG-A 独立实际验收（#78 首版，70c6358）

基线：Windows 隔离 QA 工作树 #76 fc88907 + Windows 修正 + #78 70c6358 的原始 10 文件，未修改正式项目或远端。Cloud 本地候选整合 A/C/D/P4 36 Studio 文件 267 通过，前后端 TypeScript 通过；原 A 四文件 24/24。Cloud Chromium 本体缺失，涉及真实 Chromium 的测试不做真机通过断言。

## 真实 Windows 浏览器：主链路已通过
- Chrome 1440×900，实际点击六秒测试工程上的 SceneB（3–6s），保留一条主时间线与主合成。实际发送 `{fps:30,quality:'standard',format:'mp4',start:3,end:6}`（没有 composition，根音轨保留）。HTTP 200，真实共享渲染队列完成，Studio 对应分段显示“已完成”并可查看和下载。
- 真实服务端产物经 FFprobe：H.264、640×360、30 fps、90 帧，AAC 双声道，3.000s，123824 bytes，SHA256 `e64b689c2b32baca17d50b05cc1fe94f4f443877c9df3e7594fc45c829983cc3`。无 JS pageerror；校准噪声音轨非音乐，不调用外部模型。
- 实际点击 SceneA 的“引用到 AI 输入”，对话输入展示当前分段引用，没有发送消息。第二次实际导出 0–3 秒后立即点击取消，取消 HTTP 200，真实 SSE `{"progress":5,"status":"cancelled","stage":"Render cancelled"}`，成片 view HTTP 404。真实流水线 compile aborted；没有伪造完成或留下成片。
- Artifacts：本地临时 `mohen-segment-render-OpmeUn`、`mohen-segment-cancel-gJ2WjL` 的 result.json、真实截图和第一段导出视频。测试端口 5194 已停止并确认关闭。脚本 `packages/studio/tests/e2e/mohen-segment-render.mjs` 和 `mohen-segment-cancel.mjs`（收录时改用显式隔离服务环境变量及 synthetic fixture ID 拦截，实际操作与检查逻辑一致）。

## 必须修的边界与观感
独立增加四项测试在 #78 首版实测全部失败：自定义分段删除被重新加入、取消/关闭未还原原 loopEnabled、极短范围舍入导致起止相同仍接受、原生子合成移动后旧完成产物仍被当作新范围。另本机 1440×900 实际截图显示分段区域三行占用真实时间线高度，只露轨道上边缘；“引用到 AI”后 toast 实际遮住导出按钮，第一次真实点击未发生请求，等按钮中心可实际命中后重试通过。建议收起创建/详情、减少常驻高度以及让非交互 toast 不截获鼠标；允许用户最大化/拉高时间线，不隐藏原生轨道。已向 Muse 提交具体边界复现，继续直接修复，不设置交付时间节点。首版不合并 main。

## 可迁移分段记录
本地独立基础 `27c97126`：保留工程根 `mohen-segments.json` 项目自有分段定义（非服务器 render job、认证或进度），ETag 写入支持连续排队，冲突不覆盖、重新读取才可继续，切换项目严格隔离，不触发预览重编译；真实工程包携带该 sidecar。A 的 43f6ffc 修复后，本地整合候选独立五文件 32/32（含四项原先失败的回归均转绿）。继续在整合候选接入项目文件读写 UI；新建、迁移重开、旧 job 不迁移、冲突保留本机草稿三项组件测试通过。尚未进行候选 UI 的真实 Windows 导入复测。
