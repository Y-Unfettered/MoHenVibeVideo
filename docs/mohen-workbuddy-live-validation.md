# WorkBuddy 独立登录与工程工具代理验证

基线：PR #69 的 233aff19，独立实验分支。未合并主线。

## 真实 Windows 验证

- 已安装 WorkBuddy 5.13.2，内置 CLI 2.185.0，通过 Electron Node 模式和 `--acp --serve` 成功进行 ACP 握手。
- 该版本宣告 `internal`（微信）、`external`（Google/GitHub）等认证方法。旧实现固定使用 external，并错过了登录 URL 通知、没有识别 getUserInfo 返回的 userInfo 大小写。
- 实际官方登录 URL 由 CLI 生成（www.workbuddy.cn）；独立 MoHen 配置下 authenticate 返回有效用户信息，随后 getUserInfo 与 session/new 无推理确认成功。首次成功 session/new 返回 9 个模型；后续发现模型目录可能异步填充，不能预设模型列表。
- 登录使用 Windows 用户的 LocalAppData/MoHenStudio/workbuddy-profile。独立配置不包含桌面版、Flova 的登录数据复制或共享。凭据由官方 CLI 持有，MoHen 不提取、记录或显示 token。
- 通过真实已认证 ACP 会话，官方公开 `_codebuddy.ai/delegateToolsChanged` 接受无副作用测试工具注册。此阶段未进行真实模型推理。
- CLI Node permission 模式下，实际身份查询成功，但 session/new 未完成或返回内部错误。**不能据此启用原生 ACP 执行。** 后续改由模型文本传输及 MoHen 受控工具执行。
- 官方文档：[ACP 集成](https://cloud.tencent.com/document/product/1831/137021)；[公开扩展命名空间](https://cloud.tencent.com/document/product/1831/137025)。只调用公开方法，不构造私有 runtime 授权字段。

## MoHen 工具代理

实现独立每轮 ACP 代理：注册 MoHen 自己的项目清单、源码、HyperFrames skill、精确编辑、lint/check/snapshot/render 工具。模型进程使用独立工作目录，不传真实项目目录；代理调用经当前会话和唯一请求 ID 校验，使用和 SenseNova 一样的项目快照、安全路径和事务保存机制。需要修改或导出时由 MoHen 自己审批。没有通用任意 shell 或网络工具。

受控 ACP 子进程测试发送真实 JSON-RPC 委托请求，实际读取临时 index.html、修改暂存源码，并在正常结束后保存。另有未经批准、路径越界、未知工具、重复调用、取消后不提交的回归。此测试不是实际云端 WorkBuddy 模型的推理。

## 第二轮真实模型验收（用户授权少量积分）

2027-01-01 在用户的 Windows 电脑、独立 WorkBuddy 账号中实测：

| 真实验证 | 结果 |
| --- | --- |
| 独立登录和重复启动身份查询 | 通过 |
| 实际模型目录 | 最初 9/20，稍后 23 项；动态目录，付费标识单独区分 |
| ACP 代理工具注册 | 注册响应成功，但真实模型未获工具定义，未调用 |
| 官方 HTTP MCP | 真实收到 initialize、tools/list，但模型仍未获工具定义；未调用 |
| 模型文本 JSON 操作 | GLM-5.3-Flash（无 paid 后缀）返回正确的 edit_source 与 run_hyperframes lint 请求 |
| 实际临时源码修改 | 通过：Before QA-234b34c5 → After QA-234b34c5 |
| HyperFrames lint | 首个静态测试文件缺 data-no-timeline；修正测试夹具后重放上述真实模型操作，0 错误、0 警告，源码成功提交 |
| Windows 原生 MP4 渲染 | 同一已修改临时项目独立 QA 渲染 300 秒超时，无 MP4，未通过 |
| 正式 UI 多轮结构化协议 | 受控子进程回归通过；真实 GLM 验证为上述短任务，而非完整 UI 多轮验收 |

因此选择模型文本 JSON 结构化模式。仅在已验证 WorkBuddy 5.13.2 桌面路径、真实登录且模型目录有效时提供测试入口；直接 ACP 工具执行门禁不变。CLI 使用空工具白名单、严格 MCP 配置、独立工作目录，内部工具/权限请求一律拒绝，任何直接工具事件终止。MoHen 校验整个 JSON 操作批次、路径、参数、调用次数和审批，在正常结束后事务提交修改。**这是应用级受控工具边界，不是 Windows 系统级沙箱。** 用户确认后才向 WorkBuddy 发送相关工程内容。每次修改或导出仍需要 MoHen 批准，未知/重复操作及时停止。

实际推理与 lint 已验证；Windows 预览、渲染、真实 UI 完整多轮尚待验收。不要把模型文本、MCP 注册成功或受控测试误当成原生 WorkBuddy 工具直接调用成功。
