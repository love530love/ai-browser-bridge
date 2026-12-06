# 人类等价浏览器 UI 基座：Agent 交接

> 本文是后续 Agent 接手本项目的入口，不依赖某一段对话。每次交接前先核对实际 Git、部署和测试状态；不要把本文件中的计划当成已交付能力。

## 目标

本项目的目标陈述以 `AGENTS.md` §Action rules / Incoming agent handoff 第 4 条为准：
**在用户已授权的 Chrome 上做到尽量宽的人类等价操作**，不因 URL 前缀而永久拒绝某类动作；
能力走真实通道（扩展 DOM / Chrome API / CDP / UIA / 视觉坐标 / 人工接管），
不支持就如实说不支持。本文件下方各「接手增量」只记录**已部署并有证据**的版本，不是计划清单。

## 2026-12-06 交接补记：0.54.0–0.57.2 追平 + 当前运行态 + 多角色协作实况

> 上一份接手增量停在 0.53.0（2026-11-30），而仓库已发布到 0.57.2（12-01…12-03 共 6 个版本）。
> 只读本文的 Agent 会漏掉这 6 版。本节补齐差异与今天实测到的运行态；逐项细节以
> `CHANGELOG.md` 为准，这里不复述实现。

### 1. 这段时间交付了什么（版本 → 一句话）

| 版本 | 日期 | 交付要点 | 标签 |
|---|---|---|---|
| 0.54.0 | 12-01 | 上传 verified 的 `selector`/`inputIndex` 通路；滑块 yidun / iframe / 真指针升级（152 工具） | `v0.54.0`（另有 `v0.54.0-docs.1`） |
| 0.55.0 | 12-03 | 易盾滑块 CDP 截图兜底 + 选择器回归修复 + `assist` 模式（152） | `v0.55.0` |
| 0.56.0 | 12-03 | 交互拟人化 `humanize`：逐字符输入 / 缓动滚动 / 节奏拖动（152，无新增工具） | `v0.56.0` |
| 0.57.0 | 12-03 | 新增 `browser_interaction_context`（152 → **153**）；真实性契约 `authenticity.fabricated:false`；滑块与验证码停止分支改结构化 handoff（`blocking:false`、`decisionOwner:"calling agent"`） | `v0.57.0` |
| 0.57.1 | 12-03 | 修 `anyChange` 单独期望永远无法满足；放行隐藏 file input 的 ref 上传 | `v0.57.1` |
| 0.57.2 | 12-03 | 隐藏标签入场动画冻结诊断 `pausedMotion`/`pausedAnimation` + `nextStep` 解锁路由（153，无新增工具） | `v0.57.2` |

全量回归随版本推进 1160 → 1189 → **1200 pass / 0 fail**（0.57.2）。
注意 0.57.2 的 heartbeat 曾报 `verdict:"critical"`，起因是既有的 `host_lost`
（`h-b76b872f85d347a49e00`，report_only），不是崩溃——今天该宿主已重新连上（见下）。

### 2. 今天的运行态（实测，只读）

- `node src/cli.js status`：pid **63788**，服务 / 插件 / 清单全 `0.57.2`，
  `deploymentStale:false`、`extensionVersionSkew:false`、`actionRequired:[]`，
  `hostsConnected:2`、`hostsDegraded:0`、`activeCount:0`、`queued:0`、**`tabLeases:[]`**。
- `browser_health.toolSurface`：`toolCount:153`、`coreToolCount:24`、
  `toolSurfaceHash:b077277379bd6fd4`、`staleToolSurface:false`、
  `mcpVersion` = `repoVersionOnDisk` = `0.57.2`，MCP 进程起于 06:01:56Z。
- `browser_hosts`：`h-0b47a521c4384e90beb4`（`generic`，chrome.exe，Chrome 156.0.8078.49，扩展 0.57.2）
  = **`defaultHostId`**；`h-b76b872f85d347a49e00`（`agent_embedded`，ChatGPT.exe，Chrome 158.0.8127.108，扩展 0.57.2）
  = `primaryHostId`。**内置浏览器又抢到了 primary**，省略 `hostId` 时务必以 `defaultHostId` 为准。
- Qoder 侧接入形态：插件 `ai-browser-bridge@local 0.57.2`（`plugins/cache/local/…/0.57.2`），
  注册表只有这一条；`~/.qoder/mcp.json` 里**没有**桥条目。详见
  `docs/AGENT-REGISTRATION.md` §一.2（含对 2026-09-28 那节的纠正）。

**16:2x 复核（上面那组数字已过期，照抄会误判）**：服务现为 pid **61004**（16:01:58 +0800 起），
pid 63788 不在了，ledger 对它的判级是 `unrecorded_exit`。往 `.local/service-lifecycle.jsonl`
全量看更清楚：**103 条 `service_started` 只配 18 条 `service_exited` / 18 条 `shutdown_requested`**
（另有 26 条 `restart_intent`），今天 00:00 / 00:08 / 02:13 / 05:18 / 06:01 / 08:01 六次起跑、
六次父进程各不相同（pid←ppid：9264←45148、42688←24360、16024←54836、60760←49604、63788←62700、61004←57676），
退出侧一条都没落。⇒ **`unrecorded_exit` 是这里的常态而不是例外**，别把它读成崩溃；
但反过来也别把 ledger 当可靠证据——退出写入点在 `src/server.js:2738/2763/2774`，
82.5%（85/103）的运行根本没走到，最可能是宿主控制台被关 / 进程被硬杀（Windows 下 atexit 不执行）。
**这块尚未立案**，要做的第一步是查「谁在反复拉起服务」，不是给 classify 加更多分支。
`node src/cli.js processes` 只报告不杀，可直接用于取证。

### 3. 多角色协作的真实缺口（本轮新证据，尚未动手）

`.local/audit.jsonl` 全量 38,885 行：**38,829 行（99.85%）没有 `agent` 署名**，
56 条署名里多数是测试夹具，16 条拒绝与夹具一致；`agents.json` 自 2026-10-08 建文件以来
`agents:{}` 为空；`requireAgentIdentity:false`；`tabLeases:[]`。

⇒ 桥的治理层（scope / 优先级 / tab 租约）**机制齐全但生产未用**。并发风险因此是实打实的：
两个 Agent 可以在同一个 tab 上互相打断写操作，且双方都不知道对方存在。租约守卫确实生效
（`src/server.js:2315` → `leases.guard` `src/leases.js:252` → `conflict` `src/leases.js:140`），
但**没人 claim 就永远不会触发**。

本轮只固化了约定与文档（`docs/AGENT-REGISTRATION.md` §一.7），
**没有**替别人往 `agents.json` 写名单：登记本身不会新增约束（调用仍匿名走
`registered:false, open:true`），只会让下一位读者误以为已治理。真正的下一步排序：

1. 让各家客户端在调用里传**稳定的 `agent` 名**（这是 claim/renew/release 与归属审计的前提）；
   约定见 `docs/AGENT-REGISTRATION.md` §一.7，名字与 AEP 身份对齐（`workbuddy` / `workbuddy3` /
   `workbuddy_ai` / `workbuddyai` / `qoder` 是不同主体，别混用）。
2. 需要限流或收口时再登记 scope，**必须显式带 `upload`**——
   `DEFAULT_AGENT_SCOPES` 不含它（`src/policy.js:18` 与 `:40`），登记后上传会立刻
   `agent_scope_denied`（`:170`），而 CNIPA / 政务类流程依赖上传。
3. `requireAgentIdentity` 保持 false，除非用户明确要求并确认所有客户端已署名。

### 4. 两处工具面口径修正（省下一位 Agent 两次试错）

- `node src/cli.js call <TOOL> '<JSON>'` 的真实载荷在返回对象的 **`result`** 字段下，
  顶层只有 `{"result": …}`；直接取 `j.version` / `j.hosts` 得到 `undefined` 不是服务异常。
- `CHANGELOG.md` 「未发布 — Qoder 插件与全局连接器」段末尾那句
  「`browser_health` 仍不返回 `toolSurfaceHash/staleToolSurface`，P0-0 的服务端自证字段尚未实现」
  **已过期**：0.57.2 实测两字段都在（见上）。该段其余内容是 11-17/11-18 的历史记录，保留不改。

## 2026-11-30 接手增量（0.53.0，已部署）：锚点重定位（隐私 P 档）/ Markdown 导出

- **触发**：用户调研 Scrapling 的「自适应选择器」后拍板「A：借鉴思想、不引入依赖」；锚点隐私档位 = P（仅哈希特征），Markdown 交付面 = 仅 `browser_read` 内联。
- **交付**：两个新工具（152 总量）——`browser_anchor`（locate/list；extract/candidates 为内部动作）与 `browser_anchor_write`（save/delete）。`save` 在已核实 ref 上提取特征；`locate` 重扫页面按「属性哈希 Jaccard 0.4 + 文本哈希 Jaccard 0.35 + 祖先骨架后缀 0.1 + 归一化几何 0.15」打分，`found` 需 ≥0.6 且领先 ≥0.1，`ambiguous` ≥0.45，`not_found` 只在 `coverage.complete` 时成立，跨 origin+path 回 `page_mismatch`。隐私 P 档：页面侧只出 token，服务侧本地随机 salt + HMAC-SHA256 存 16 位哈希，明文不落盘；`.local/anchors.json` 0600 原子写，损坏即 `available:false` 且不覆盖没有。`browser_read` 增加 `format:"markdown"`（GFM：标题/列表/链接/表格/围栏代码/引用/图片，同预算、Unicode 截断标记、cheap 模式回 `formatIgnored`）。
- **复验**：全量 `npm test` **1160/1160**；新增 `test/anchor.test.js` 9 项 + `test/read-markdown.test.js` 4 项（schema 边界、隐私断言、打分确定性、五状态、源码契约）。技能同步：bridge skill 增加锚点与 Markdown 路由。
- **部署证据（2026-11-30 17:43–17:44 +0800）**：`restart-service-when-idle --apply` intent `fe8574c6…`，pid 30896 → **86204**，`serviceVersion:"0.53.0"`、`runningBuildId = diskBuildId = 7bcb8d6a…`、`deploymentStale:false`；两宿主 `chrome.runtime.reload` 自载 0.53.0（`foregroundTaken:false`、`errorJournal:"none_recorded"`）：`h-0b47a521c4384e90beb4`（Chrome 156.0.8078.49，session `350dbebb…` → `8425eff0…`）与 `h-b76b872f85d347a49e00`（内嵌 Chrome 158.0.8127.89，session `bc398482…` → `1ed8dfb9…`）；`status` → `extensionVersionSkew:false`、`upgradeRequired:false`、`actionRequired:[]`；`heartbeat` → `verdict:"clean"`、`provenClean:true`、`findings:[]`。插件 `ai-browser-bridge@local v0.53.0` 安装到 `plugins/cache/local/ai-browser-bridge/0.53.0`，stdio 探针 **152** 工具、`browser_read.format` 枚举含 `markdown`、两资源齐全；ZIP `ai-browser-bridge-0.53.0.zip` 22876 字节、SHA256 `95d1e13e…98d6`。旧会话可能缓存 150 工具 schema，新会话才注入 152。
- **发布**：发版提交 `5034038` 附 annotated tag `v0.53.0` 并推送 `origin`；GitHub Release `v0.53.0` 携带 `ai-browser-bridge-0.53.0.zip`（22876 字节，SHA256 `95d1e13e…98d6`，下载回读逐字节一致），远程安装命令 `qoder plugin install https://github.com/love530love/ai-browser-bridge/releases/download/v0.53.0/ai-browser-bridge-0.53.0.zip --scope user`。
- **边界**：锚点只对同 origin+path 内的改版有证据力；同文本/属性的多个按钮只能 `ambiguous` 显式选择；locate 命中须有界验证后才可写入；Markdown 是可见文本投影而非正文抽取。

## 2026-11-24 接手增量（0.52.0，已部署）：重型图形验证码一等能力 / 本地靶场实测

- **触发**：用户要求把字符型图形验证码与 Google 式图片九宫格（识别物品、连续多轮点选）升级为一等能力，并授权「不行就创造/安全激发一个该种重型复杂验证码的处理场景，然后边验证边修」。
- **交付**：5 个新工具（150 总量）——`browser_captcha_probe`（全帧只读探测，`@frameN` ref，父页 iframe 清单含 srcPath）、`browser_captcha_capture`（同帧元素框 / 跨帧宿主 iframe 框裁切放大）、`browser_captcha_read_character`（高倍捕获 + 本机 Windows OCR + 长度/字符集归一，回候选、放大图与 input/submit/refresh ref，绝不代填）、`browser_captcha_refresh_verified`（只点一次刷新并轮询 token 变化）、`browser_captcha_click_verified`（token/格数复核、逐格同步观测、`submit:true` 判 `passed|next_round|rejected|uncertain`，不确定永不重放）。本地靶场 `scripts/captcha-lab/server.mjs`：父页 `:8771` + 跨域 frame `:8772`，字符码 120 秒 TTL、刷新作废、错误可见提示；九宫格两轮（正方形→圆形）、Google 选择器、错误 `.rc-imageselect-incorrect-response`、两轮全对才显示「验证成功」。实打修复 4 个真实缺陷：worker 误读 `pre.challenge` 导致刷新/点选永远 `challenge_not_found`；字符码 token 缺图片指纹且 status 路径不重识别字符对；captcha 工具 `frame` 上限 200 拒绝四位真实 frameId（1063）；read_character 不回 submit ref。
- **实打证据（2026-11-24 15:39–15:48 +0800，标签页 hidden、零前台切换）**：字符码读图真值 `E7TX`（OCR 只回 `E7`）→ `fill_verified valueMatches` → `click_verified textAppears:"验证成功"` **elapsedMs 1**，靶场 `accepted:true`；过期提交那次被如实判 `uncertain` 且页面显示「验证码已过期」，未重放。九宫格 probe 找到 frame 1063、hosts 带 `http://127.0.0.1:8772/frame`；第 1 轮 `[0,5,6]` → `next_round`（triangles，token `d11cf94`）；第 2 轮 `[0,2,4]` → `pass_marker`；故意全选 9 格 → `failed/rejected`（错误文本「验证失败，请重试」，日志 `chosenCount:9,targetCount:4`）；刷新 `bdc3c76→7e868fff` 后再次两轮通过。本机 OCR 事实：en-US 组件缺失（纯位图也零行），`zh-Hans-CN` 可部分识别，故读码必须回原图供视觉复核。
- **复验**：全量 `npm test` **1147/1147**（exit 0）；新增 `test/captcha.test.js` 9 项；文本意图索引 3886 字节（上限按意图 3800 → 4000）。技能同步：bridge skill 增加 captcha 全流程路由，CNIPA skill §6 的「字符码人工识别」改为 `browser_captcha_read_character` 配方。
- **部署证据（2026-11-24 15:50–15:52 +0800）**：`restart-service-when-idle --apply` intent `68c381a7…`，pid 128304 → **53644**，`serviceVersion:"0.52.0"`、`runningBuildId = diskBuildId = c5d43ab0…`、`deploymentStale:false`；两宿主均 `extensionVersion:"0.52.0"`：`h-0b47a521c4384e90beb4`（系统 Chrome 156.0.8078.49）与 `h-b76b872f85d347a49e00`（内嵌 Chrome 158.0.8127.37）；`status` → `extensionVersionSkew:false`、`upgradeRequired:false`、`actionRequired:[]`。插件 `ai-browser-bridge@local v0.52.0` 已安装到 `plugins/cache/local/ai-browser-bridge/0.52.0`，独立 stdio 探针 **150** 工具、5 个 captcha 工具、两个资源；ZIP `ai-browser-bridge-0.52.0.zip` 22217 字节、SHA256 `da43449a…b1e1`。旧会话可能缓存 145 工具 schema，新会话才注入 150。
- **边界**：只用于用户自己授权流程的正常安全验证；不接第三方打码、不碰凭据、不绕权限提示；字符码可能被读错（原图随回）；canvas-only 网格无逐格信号时只能 `uncertain`；点选是合成事件，站点仍自行判卷。未实现旋转/多缺口/动态难度网格、hCaptcha 专有语义、视觉模型自动选格。

## 2026-11-24 接手增量（0.51.0，已部署）：现场反馈闭环 / 滑块拼图一等能力 / PDF 与指针证据

- **触发**：2026-11-24 CNIPA 商标实战两份现场报告（`docs/FIELD-REPORT-20261124-cnipa-pdfsave-blank-tab.md`、`docs/FIELD-REPORT-20261124-cnipa-sso-slider.md`）与「发送邮箱/短信验证码前的拼图拦截」反馈。
- **交付**：`browser_pdf_save` 打印前探测浮层并自动切换 `screen` 媒体（回执 `media`/`mediaReason`/`overlay`），源标签被打印管线置空时回 `tabBlanked`/`tabAfterUrl` 与恢复指令（警告 `source_tab_blanked`），下载记录不可见时回 `downloadRecordVisible:false`（警告 `download_record_not_visible`）；指针路径按下后必定释放（看门狗 + 页面级 `mouseup` 回退），回执 `release:{reason,method,released,x,y}`，修复 catch 分支提前构造导致 `released` 恒 false；`anyChange` 增加内联样式/class 签名，新增 `elementGeometryChange {selector,tolerancePx}` 与 `anyAttributeChange {selector,attribute?}`，两者只在派发后接收 `targetBaseline`；新增 `browser_slider_probe` 与 `browser_slider_solve_verified`（refreshFirst 默认开、同步拖拽隐藏标签可用、只认 `overlay_closed|pass_marker`、未观测回 `uncertain` 且不重放），工具数 143 → **145**；隐藏标签 eval 超时证据带 `timerThrottling`。
- **复验**：全量 `npm test` **1138/1138**（exit 0）；新增 `test/slider-verification.test.js` 7 项，`test/cdp-advanced.test.js` +6 项 PDF，`test/error-journal.test.js` +3 项指针释放；`test/host-status-e2e.test.js` 修复偶发 bad-port 重绑。技能同步：bridge skill 增加滑块路由与期望匹配器口径，CNIPA skill 新增 §6 发码前滑块配方。
- **部署证据（2026-11-24 13:27–13:28 +0800）**：`restart-service-when-idle --apply` intent `2bd31c66…`，pid 86048 → **47940**，`serviceVersion:"0.51.0"`、`runningBuildId = diskBuildId = 88bb837b…`、`deploymentStale:false`。两个宿主各自 `chrome.runtime.reload` 到扩展 0.51.0（`foregroundTaken:false`、`errorJournal.state:"none_recorded"`）：`h-0b47a521c4384e90beb4`（系统 Chrome 156.0.8078.49，session `f9fd3e7b…` → `907bc4f0…`）与 `h-b76b872f85d347a49e00`（ChatGPT 内嵌 Chrome 158.0.8127.37，session → `5f5db713…`）。插件 `ai-browser-bridge@local v0.51.0` 已安装到 `plugins/cache/local/ai-browser-bridge/0.51.0`，其 `bin/launch-bridge.mjs` 独立 stdio 探针得到 **145** 工具（含两个滑块工具）与两个资源。
- **复验状态**：`status` → `deploymentStale:false`、`extensionVersionSkew:false`、`upgradeRequired:false`、`actionRequired:[]`；`browser_hosts` 两宿主均 `extensionVersion:"0.51.0"`；`browser_health.toolSurface` → `status:"current"`、`toolCount:145`、`coreToolCount:24`、hash `dc2c652d…`；`heartbeat` → `verdict:"clean"`、`provenClean:true`、`findings:[]`、`degraded:false`；文本意图索引 3740 字节（上限 3800）。
- **发布**：发版提交附 annotated tag `v0.51.0` 并推送 `origin`；GitHub Release `v0.51.0` 携带 `ai-browser-bridge-0.51.0.zip`（21553 字节，SHA256 `a455d0ed…e9f3`），远程安装命令 `qoder plugin install https://github.com/love530love/ai-browser-bridge/releases/download/v0.51.0/ai-browser-bridge-0.51.0.zip --scope user`。旧会话可能缓存 143 工具 schema，新会话才注入 145。
- **边界**：字符型图形验证码仍交人工；canvas/无 CORS 图片 `unsupported`；求解成功不等于验证码已发出；PDF `screen` 媒体只保证浮层进入可打印树；指针看门狗是安全释放而非完整手势证明。未实现旋转/多缺口拼图、视觉模型求偏移、打印前等待网络空闲。

## 2026-11-23 接手增量（0.50.0，已部署）：工具发现整体化 / 弱 agent 不再卡在首批

- **交付**：`tools/list` 改为核心 24 个日常工具优先、全量 143 个工具紧随其后（不删、不隐藏）；新增服务本地只读 `browser_tool_search`（确定性 `basis` 排名，下划线分词，写工具带 `verifiedVariant`）与 `browser_tool_schema`（精确 schema，未知名给建议与搜索下一步）；未知工具名统一返回 `code:"UNKNOWN_TOOL"` + `suggestedTools` + `nextStep`（HTTP 400 与 MCP `isError` 同构）；MCP initialize 说明压缩，全契约移入 `bridge://capabilities`（与 skill 资源并存）；`browser_health.toolSurface` 报告 current/stale、`toolCount`、hash、 `coreToolCount`；warnings/handoff 仅 advisory，不阻断能力。弱 agent 基准：旧行为 5/5 卡死，当前 5/5 恢复、4/5 首结果命中、0 假成功。
- **部署证据（2026-11-23 09:58–10:00 +0800）**：`restart-service-when-idle --apply` intent `796f430f…`，pid 7916 → **86048**，`runningBuildId = diskBuildId = 2818aa40…`。两个宿主各自 `chrome.runtime.reload` 到扩展 0.50.0（`foregroundTaken:false`）：`h-b76b872f85d347a49e00`（ChatGPT 内嵌 Chrome 158.0.8127.37，session `69bef659…` → `e4a9d988…`）与 `h-0b47a521c4384e90beb4`（session `9820c2da…` → `26e796aa…`）。插件 `ai-browser-bridge@local v0.50.0` 已安装到 `plugins/cache/local/ai-browser-bridge/0.50.0`，其 `bin/launch-bridge.mjs` 独立 stdio 探针得到 **143** 工具与两个资源。
- **复验**：全量 `npm test` **1122/1122**（exit 0）；`status` → `deploymentStale:false`、`extensionVersionSkew:false`、`actionRequired:[]`；`browser_health.toolSurface` → `status:"current"`、`toolCount:143`、`coreToolCount:24`、hash `4eba660f…`；`heartbeat` → `verdict:"clean"`、`provenClean:true`、`findings:[]`、`degraded:false`；文本意图索引 3687 字节（上限 3800）。
- **发布硬规则**：本次已按「服务 + 扩展（两宿主）+ 插件 + 测试 + 文档」全同步并逐项验证，发版提交 `27ea46a` 已附 annotated tag `v0.50.0` 并推送 `origin`；今后每次发版推送都必须带对应版本标签。旧会话可能缓存 141 工具 schema，需新会话才注入 143。
- **远端插件发布**：GitHub Release `v0.50.0` 已创建（`Latest`），asset `ai-browser-bridge-0.50.0.zip` 20411 字节、SHA256 `7cdd9ed7…c57`，下载副本摘要与本地一致：https://github.com/love530love/ai-browser-bridge/releases/tag/v0.50.0 。远程安装：`qoder plugin install https://github.com/love530love/ai-browser-bridge/releases/download/v0.50.0/ai-browser-bridge-0.50.0.zip --scope user`。此前 Release 停在 `v0.42.3`，0.43–0.49 未回填；「发版必须同时发布 Release 插件包并校验摘要」已写入 `AGENTS.md` 第 9 步。远程安装命令实测退出 0（本机已装同版，记录未重复变更）。
- **边界**：检索为词法排名而非语义模型；核心档只决定顺序；`warnings`/`handoff` 不改变 verified 写契约、秘密守卫与确认串。未实现：embedding 检索、主动注入完整摘要、跨会话 hash 固定校验。

## 2026-11-20 接手增量（0.49.0，已部署）：URL 直达下载 / 外部下载管理器误报识别

- **交付**：新增浏览器级 `browser_download_url`（确认串 `start_download_once`），只接受 http(s)，经 `chrome.downloads.download` 启动恰好一次下载并返回准确 `downloadId`；拒绝 URL 内嵌凭据与越界文件名，`saveAs:false` + `uniquify`，回执不回声 URL。`browser_downloads` / `browser_download_wait` 识别 `interrupted + USER_CANCELED + 0 字节` 为 `externalDownloadManagerSuspected`，返回 `suspectedDownloadIds` 与 `recommendedNextAction`，不再诱导重放。工具面 140 → **141**。
- **部署证据（2026-11-20 12:15–12:18 +0800）**：`restart-service-when-idle --apply` intent `58a3e258…`，旧 pid 3772 → 新 pid **7916**，`runningBuildId = diskBuildId = b3e53eb0…`。两个宿主各自 `chrome.runtime.reload` 到扩展 0.49.0（`foregroundTaken:false`）：`h-0b47a521c4384e90beb4`（系统 Chrome 156）与 `h-b76b872f85d347a49e00`（ChatGPT 内嵌 Chrome 157）。插件 `ai-browser-bridge@local v0.49.0` 已安装到 `plugins/cache/local/ai-browser-bridge/0.49.0`。
- **复验**：全量 `npm test` **1110/1110**；`heartbeat` → `verdict:"clean"`、`provenClean:true`、`findings:[]`；`status` → `extensionVersionSkew:false`、`deploymentStale:false`、`actionRequired:[]`、`hostsDegraded:0`；独立 stdio 探针经已安装插件的 `bin/launch-bridge.mjs` 得到 **141** 个工具。
- **发布硬规则**：每次版本更新必须同步服务、扩展、插件与测试面；规则已写入 `AGENTS.md` 与 `docs/DEVELOPMENT-GUIDE.md`。当前旧会话可能仍缓存 140 工具 schema，新会话才会加载 141。
- **边界**：页面点击仍无法可靠关联它创建的下载项；外部管理器识别是启发式，真实用户取消会呈现同一模式；DPI 问题属于 `windows_control`，未塞入 Bridge。

## 2026-11-16 接手增量（0.46.0，已部署）：统一失败错误码 / 页面 DOM 脚本兜底 / P4 跨页面基准

触发：P3 之后要求用真实页面表面验收「后台也能驱动、失败可分支、绝不假成功」。基准第一次跑就抓到三个真问题：Chrome 156 的 `Debugger.enable` replay 漏报主世界页面脚本；后台标签里 `confirm()` 被 Chrome 静默压掉，调用方只能干等到超时；下载探针把 `tabId` 传给不接受它的下载工具。

### 交付内容

- **统一失败错误码（P1 第一项）**：新增 `src/error-codes.js`。六个族 `HOST_FLAPPED` / `TAB_OCCLUDED` / `CSP_BLOCKED` / `DEBUGGER_STUCK` / `TARGET_GONE` / `TIMEOUT_UNKNOWN` 按证据顺序分类（CSP → 调试器 → 目标消失 → 宿主断连 → 可见性 → 超时），`codeForReason` 只从已观察到的 reason 文本归类、不改写原文；`applyErrorCode` 在服务 `finish()` 统一附加且**不覆盖**生产方自报的 code；`ERROR_CODE_GUIDE` 给每族 `retryPolicy`（`read_only` / `never`）与下一步。扩展侧新增超时看门狗（`executeWithBudget` / `classifyCommandTimeout`）：命令超预算时先用 tab/窗口级证据自报（不注入页面），服务侧超时从此只表示「扩展没回话」。`test/error-codes.test.js` 覆盖分类优先级与不覆盖语义。
- **页面 DOM 脚本兜底**：`extension/deep-perception.js` 的 `browser_script_inventory` / `browser_source_map` 在 CDP 清单之外合并 `document.scripts`（主世界注入一次，有界），新增 `pageScriptCount` / `cdpScriptCount` / `script.source:"page_dom"`。按 URL 选中页面脚本时用扩展 fetch 取文本，以 `sourceMapUrlFromScriptText` 取最后一个 `sourceMappingURL`（`//#` 与 `//@` 都支持）再解析 map；截断的 inline map 报 `partial` 而不是按前缀解析。
- **P4 跨页面基准（`test/bench/surfaces.js` + `surfaces-run.js`）**：本地 fixture 十个表面（shadow DOM、iframe 表单、无 role 卡片、虚拟列表、遮挡浮层、原生 `confirm()`、HTML5 拖拽、canvas 文字、source map、打印下载），**服务端写记录是唯一判据**。输出首击成功率、恢复次数、`false_success`（验证成功但服务端无写）、每任务与全局前台变化、步骤数与耗时；8 条不变量、退出码 `0=全过 / 1=不变量破 / 2=环境阻塞`（扩展版本与源码不一致直接拒绝跑）。结构化后台拒绝（`skipped` 且 `claimedVerifiedWrites === 0`）是唯一可接受的跳过形态。
- **后台对话框结构化拒绝**：`browser_dialog action:"wait"` 在文档隐藏（标签非激活或窗口最小化）时不再等满 `timeoutMs`，直接返回 `status:"not_dispatched"`、`reason:"dialog_suppressed_in_background_tab"`、`code:"TAB_OCCLUDED"`，附 tab/window 证据与「需要人类把标签切到前台一次」的下一步；该路径不打开调试会话（不挂横幅）。真机实测拒绝耗时 **6 ms**（原为 12203 ms 空等）。
- **下载探针按 `downloadId` 记分**：data URL 下载不保留请求文件名（实测落成 `download (n).pdf`），基准改以 `browser_pdf_save` 返回的 `downloadId` 为锚点，`browser_download_wait` 读真实路径，校验 `%PDF-` 魔数并只删除本次创建的文件；下载工具不再被塞 `tabId`。

### 验收状态（接手必复核）

- 全量 `npm test` → **1074/1074**（exit 0，0 fail，约 132s，0.46.0）。
- **已部署（2026-11-16 22:07–22:24 本地）**：`restart-service-when-idle --apply` intent `1a87f5b1…` → 服务 0.46.0（pid 16096）；收尾修复后再次 intent `f71db9ea…` → pid **66844**，buildId **`e8c61b9f…`** 与磁盘一致。两个宿主均 `chrome.runtime.reload` 到扩展 0.46.0（`foregroundTaken:false`）：`h-0b47a521c4384e90beb4`（系统 Chrome）与 `h-b76b872f85d347a49e00`（ChatGPT 内嵌，`hostKindObserved:"agent_embedded"`）。
- **真机基准 `node test/bench/surfaces-run.js` → 8/8 不变量、EXIT=0、52.1s**：7 个表面里 6 个命中服务端写；`native-dialog` 以 `TAB_OCCLUDED` 结构化跳过（页面仍可读、`pageResponsive:true`，不记为成功）；`false_success=0`；前台变化 **0**（全局 `active false→false`、`windowFocused false→false`、`visibility hidden→hidden`）；拖拽自动路径降级后仅一次合成恢复，服务端写仍为 1；OCR 读到 3 行并含 `7319`；source map 经 `page_fetch` 解析到 `src/app.ts`；下载 `state=complete`、`%PDF-`、本次文件已删除。
- 部署后复验：`upgrade-check` 全 `ok:true`；`doctor-lite.bat` 退出 0（4 通过 / 0 失败 / 2 未知）；`doctor.bat` 退出 0 且 `version-match` 通过；`heartbeat --no-remediate` → `verdict:"clean"`、`provenClean:true`、`findings:[]`；`restart-service-when-idle` 只读预检 → `status:"not_needed"`。
- 未推送远端、未打 tag/Release。

### 已知边界

- 隐藏标签里的 JavaScript 对话框由 Chrome 直接压掉（`confirm()` 立刻返回默认值，渲染进程不冻结），后台不可能让它「显示出来」；要真正回答对话框必须由人类把标签切到前台一次，桥不会自行激活标签。基准只验收拒绝的诚实性。
- 下载文件名来自 Chrome 的 data URL 命名规则，不能作为判据；判据是 `downloadId`、`state`、`%PDF-` 与删除动作。
- 基准 fixture 是固定的本地十表面语料，不是任意网站的通用通过率；`surfaces-run.json` 是本地运行产物（已 gitignore），不随仓库分发。
- 统一错误码之外，P1 其余五项（`operationId` + `browser_operation_status`、hosts 翻转统计、`browser_debugger action:"recover"`、`hostId:tabKey` / `browser_tabs_hung`、`doctor` 强 CSP 探针）仍未实现。

## 2026-11-16 接手增量（0.45.0，已部署）：部署陈旧可见 / 空闲门控重启 / 自启纳管

触发：另一台 Windows 11 笔记本（love-PC，0.37.4 → 0.42.3）的安装部署与热更新反馈，已固化为用户级技能 `ai-browser-bridge-upgrade`。反馈中的 P1-1 / P1-2 / P2-3 / P2-4 / P2-5 / P2-6 全部落地，未削弱 `-Heartbeat` 既有安全门控。

### 交付内容

- **部署陈旧可见（P1-1 / P2-3）**：`src/deployment-status.js` 由服务每 15 秒重算一次，`queueSnapshot()`、`/status`、WebSocket `ready` 均携带 `deployment { runningBuildId, diskBuildId, runningVersion, manifestVersion, extensionVersion, deploymentStale, actionRequired }`；只在变化时向认证连接广播 `deployment-status`。扩展面板（`extension/panel-status.js` + `panel.html`）在源码落后或扩展版本偏差时显示提示，不再只显示「已连接」。
- **空闲门控官方重启（P1-1 / P2-6）**：新增 `src/service-restart.js` + `node src/cli.js restart-service-when-idle [--apply] [--timeout-ms N] [--poll-ms N]`。预检：认证 `/status` pid === LISTENING pid、进程命令行证明 `src/server.js`（绝对路径须在项目根内，相对路径可接受）、看门狗 pwsh/powershell + `watch-service.ps1` + 项目根、队列/租约/桌面操作/维护锁全空闲、running ≠ disk buildId。通过后写 `restart_intent`，`POST /restart-when-idle`（精确确认串 + 可选 `expectedBuildId`/`diskBuildId`），服务自查空闲后自行退出，看门狗拉起新源码，CLI 有界轮询到 `buildId === 磁盘 buildId`（`status:verified`）。拒绝不发信号；旧服务返回 `restart_endpoint_unavailable`；`uncertain` 不重放；永不使用 `stop.ps1` 或按 pid 文件杀进程。
- **升级入口收敛（P1-2）**：`scripts/upgrade.ps1` 默认只运行只读 `upgrade-check`，旧流程需 `-Legacy`；`docs/UPGRADE-OPERATIONS.md` 重写为唯一官方五步流程；`upgrade-check` 服务层直接输出官方重启命令与迁移说明。
- **自启外部任务纳管（P2-4）**：`install-autostart.ps1 -AdoptExternal` 先以 `schtasks /query /xml` 核验任务动作引用本项目 `watch-service.ps1`，通过才写 `adopted:true` 清单条目与证据；动作不符即拒绝。`uninstall-autostart.ps1` 新增只读 `[residual]` 扫描（HKCU Run + 启动文件夹），只报告不删除。
- **巡检二路冲突预检（P2-5）**：`-Heartbeat` 在任何写入前扫描 HKCU Run、启动快捷方式、计划任务中的第二路巡检；发现即打印 `REFUSED`、证据与 clock_drift 警示并 `exit 3`，仅 `-Force` 可显式覆盖。

### 验收状态（接手必复核）

- 定向：`service-restart` / `upgrade-check` / `deployment-status` / `panel-status` → 27/27；`bridge` → 35/35；`autostart-options` → 10/10。
- PowerShell 解析检查（install / uninstall / upgrade）→ `PARSE_OK`。
- 全量 `npm test` → **1057/1057**（exit 0，0 fail，约 163s，0.45.0 升版后）。
- **已部署（2026-11-16 21:07 本地）**：首次迁移按项目自身模式执行——复核 LISTENING pid 39432 与 NtQuery 命令行后，写 `restart_intent`（`requestedBy:"cli"`、`reason:"idle_restart_migration"`、running `4f49e1b5…` → disk `4aac61ae…`）并 `SIGTERM`；看门狗 4 秒内以 0.45.0 启动（pid 47708，buildId `4aac61ae…`，命令行证明为本项目 `src/server.js`）。`service-history` 将该次退出归类为 `planned_restart`（`exitRecorded:false`：Windows 上 SIGTERM 为强制终止，不影响有 intent 的归因）。
- 两个宿主均经 `chrome.runtime.reload` 自重载至扩展 0.45.0（`foregroundTaken:false`，未开 tab、未抬窗口）：默认 Chrome 宿主 `h-0b47a521c4384e90beb4`、内嵌宿主 `h-b76b872f85d347a49e00`（ChatGPT）。`/status.deployment` → `deploymentStale:false`、`extensionVersionSkew:false`、`upgradeRequired:false`、`actionRequired:[]`、`errors:[]`。
- 部署后复验：`upgrade-check` 服务/扩展/清单/配置/git 全 `ok:true`；`doctor-lite.bat` 退出 0（4 通过 / 0 失败 / 2 未知）；`doctor.bat` 退出 0 且 `ok:true`、`version-match` 通过；`heartbeat --no-remediate` → `verdict:"clean"`、`provenClean:true`、`findings:[]`；`restart-service-when-idle`（只读预检）→ `status:"not_needed"`，listener 与 watchdog 身份均 `identityVerified:true`（新 NtQuery 快路径，CIM 未被调用）。
- 部署中发现 `doctor-lite.bat` 工作树为 LF 换行，cmd.exe 将其解析为乱码并退 1；已就地转 CRLF（索引为 LF + `core.autocrlf=true`，归一化后 `git diff` 为空），并新增 `.gitattributes` 固定 `*.bat` 以 CRLF 检出。
- 未推送远端、未打 tag/Release；扩展面板 UI 未做肉眼检查（全程无前台动作），面板提示逻辑由单元测试与 `/status.deployment` 覆盖。

### 已知边界

- 重启命令只让服务换到磁盘源码：不拉取、不重载扩展、不改配置；四层仍由 `upgrade-check` 逐层报告。
- 看门狗默认仍只报告 `build-stale-restart-needed`；除官方重启命令与心跳白名单外没有新增自动重启路径。
- 收养是显式所有权声明；未收养的外部计划任务卸载后仍可能拉起守护，卸载只报告不删除。
- `deploymentStale` 是构建摘要比较，不是签名或依赖完整性证明。

## 2026-11-16 接手增量（P3，工作树）：弱 Agent 并发排队、恢复与工具遍历引导 + 可选本地模型

触发：用户要求在 P0/P1/P2 之后继续补齐「弱 Agent 在高并发时主动管理排队、引导等待、引导遍历可用能力工具」的能力，并探索项目内小模型 / Chrome 内置模型作为可选增强。

### 交付内容

- **`browser_agent_advice`（service-local，只读，永不入队）**：输入目标、打算调用的 `toolName`、可选 `urgency`、`hostId`、`tabId`、`lastResult`、`allowSwitchHost`、`modelProvider`、`includeModel`；输出**一个** `decision`（`proceed|wait|diagnose|plan|retry_with_changes|switch_host|start_browser|escalate|stop`）、`estimatedWaitMs`（250–120000，含 basis/confidence）、`blockers`、`toolTrail`、可直接执行的 `nextStep`。它只读队列、车道、tab 租约、维护与宿主元数据，不读页面文本，不派发、不批准写、不证明结果。
- **决策来源优先级**：`nextStepFor(lastResult)` 的具体失败建议 > 通用重复抑制/不确定写 > 未知工具 > 无宿主/扩展暂停/需启动 > 请求宿主缺失/断连 > 维护门禁 > 桌面通道 > 全局租约 > 无工具 plan/diagnose > 本地工具 proceed > tab 租约 > 同 tab 忙 > 写车道（读排空/读车道满）> 队列满 > AI 耗尽 escalate > proceed。`uncertain` 写会变成重新观察的读；`duplicate_suppressed` 直接 `stop`，不劝重试。
- **等待估算**：使用 `queueSnapshot()` 新增的 `activeByHost`（lane/tabId/readOnly）、`queuedJobs`、`queueLimit`、`extensionPaused` 与工具 EWMA `toolDurations`；无样本时给 `confidence:"low"` 的默认延迟，读车道等待是下界而不是承诺。
- **排队主动管理**：写任务遇到本宿主读排空、读车道满、同 tab 忙时给出带 `browser_wait_until_ready` 的 `wait` 步骤；本地工具（health/capabilities/index/queue/hosts/lease/desktop 等）在队列满或维护期间仍可 proceed；`switch_host` 只有在调用方显式 `allowSwitchHost:true` 且目标宿主可连接时才出现，绝不静默迁移。
- **工具遍历**：建议携带 `toolTrail` 与更简单的候选链（来自 `capabilityGuide`），弱调用方无需自己读完 index。
- **Chrome 内置模型**：`browser_local_judge` 新增第三种 `mode:"triage"`，只接收队列元数据（工具名、车道、队列深度、估算等待、blockers 等），不接收页面文本；`modelProvider:"chrome"` 只准备 triage 参数，不在服务端调用模型。
- **项目内小模型**：新增 `src/local-model.js`，仅 loopback OpenAI 兼容端点；无 URL 凭据/查询/片段；可选 bearer token 只从环境变量读取且不回显；最多 2 并发、有界超时与输出、严格 JSON；失败降级 `unavailable` 且从不抛错。`modelProvider:"auto"`（默认）在 `includeModel:true` 或 `AIB_LOCAL_MODEL_AUTO=1` 时才真正调用；`"off"` 纯确定性；`"local"` 强制调用。
- **模型只作第二意见**：`mergeModelAdvice` 保留确定性决策，模型只能增加谨慎或建议候选链内的工具，不能把 `wait` 改成 `proceed`，不能授权写，不能改变宿主路由。
- **引导接入**：`browser_agent_guide` 首步、`capability-guide.js` 的 `multi-agent` 意图、`FOCUS_POLICY.backgroundSafeTools`、`priority-engine` 读分类、`tool-index` debug 组与别名（排队/并发/建议/下一步/queue/advisory/guidance）同步；紧凑索引仍 **3472 字节**（<3500 预算）。

### 验收状态（接手必复核）

- P3 定向：`node --test test/agent-advice.test.js test/local-model.test.js test/agent-advice-bridge.test.js` → **39/39**（24 + 15 + 5）。
- 全量 `npm test` → **1031/1031**（exit 0，0 fail，约 152s，0.44.0 升版后复跑）。
- P2/发现链定向（deep-perception、perception-contract、locator-resolver、capability-guide、tool-index、local-store）在同一轮全量中通过。
- **未部署**：服务仍为 0.43.0 / 旧 buildId，扩展仍 0.43.0；`browser_agent_advice` 只存在于工作树。MCP 工具清单需宿主重连后才会出现。
- 未做真实页面高并发压测；P4 基准仍待执行。

### 已知边界

- `estimatedWaitMs` 是 EWMA 估计，不是完成承诺；新到达任务可能延长等待。
- 建议不授予写权限：`browser_agent_advice` 在 `policy.evaluate` 之后、维护/宿主门禁之前执行，仍受策略治理。
- 模型不可用、未配置或超时不影响确定性路径；`chrome` 模式需要调用方自行执行 triage，且结果始终 `authority:"advisory_only"`。
- `toolDurations` 来自本地账本，只含工具名、宿主与耗时，不含页面内容。

## 2026-11-16 接手增量（P2，工作树）：源码 / F12 / 网络深度感知

触发：继续 P1 之后的「页面理解纵深」——DOM 看不到的脚本来源、source map、事件监听、组件树与资源瀑布，用只读证据补齐，不新增写通道。

### 交付内容

- **`extension/deep-perception.js`**：五个只读工具统一经 `worker.js` 命名路由接入，复用已有 debugger 会话时不会出现第二个调试横幅；临时 attachment 在返回前 detach。
  - `browser_script_inventory`：DevTools Sources 文件列表（scriptId、URL、大小、行范围、module、sourceMappingURL），可选 `urlFilter`、`includeSource`（需唯一 scriptId，返回页面 JavaScript，属不可信数据）。只读有界窗口，报告 `totalScripts/matchedCount`，不假装完整。
  - `browser_source_map`：读取并解析脚本声明的 source map；支持 indexed map、`line/column` 原始位置映射、`sourceIndex` 预览嵌入源码。先按页面源获取（带上页面 Cookie/origin），再以扩展源兜底；`maxBytes` 默认 8 MB、硬上限 20 MB，超限返回 `partial` 而不是把 JSON 截断成解析错误；无 `sourceMappingURL` 是 `not_found`。
  - `browser_event_listeners`：元素或 document 上的监听器（类型、capture/passive/once、脚本 URL、行列、处理器预览）。选择器必须唯一，多匹配为 `ambiguous`；支持 `includeAncestors`、`types`；只读，document 选择器不穿 shadow root。
  - `browser_dom_snapshot`：有界结构树（含 open shadow root），保留 wrapper 与隐藏节点，报告 `shadowRoots`/`iframes`/`truncated`；只返回标签、id/class/role/type/name 与 data-/aria- 属性名，不返回 href/src/value；`includeText`/`includeRects`/`includeVisibility` 为显式可选项；主 frame only，不修改页面。
  - `browser_framework_tree`：React fibers、Vue 2/3、Angular、Svelte 一次检测并全部报告；默认省略值，`includeValues`/`includeHost` 显式开启；Angular 只给公开归属的扁平列表，Svelte 生产环境无实例树时如实说明；组件元数据不是 ref。
- **网络瀑布**：`browser_network_summary` 的 `includeTiming:true` 增加 Resource Timing 各阶段（redirect/DNS/connect/TLS/request/response）、`nextHopProtocol`、`redirectCount`、transfer/encoded/decoded sizes、`renderBlockingStatus`、`responseStatus` 与 Server-Timing 名称/耗时；仍不含 header 与 body。
- **工具治理**：五个工具均为只读，未加入 `WRITE_TOOLS`；`tool-index`、`priority-engine` 读分类、`capability-guide.js` 的 source/事件/framework 意图与 `FOCUS_POLICY.backgroundSafeTools` 同步；source/组件证据不返回 ref，动作仍须 `browser_find_element` / `browser_locate` + `_verified`。
- **文档**：`README.md`、`AGENTS.md`、`skills/ai-browser-bridge/SKILL.md`、`docs/AGENT-FIRST-STRATEGY-2026.md` 写明深度感知工具的用途与「证据非 ref」边界。

### 验收状态（接手必复核）

- `node --test test/deep-perception.test.js` → **15/15**（含会话复用、busy debugger、注入包装、受限页 blocked）。
- 全量 `npm test` → **1031/1031**（exit 0，约 152s，0.44.0 升版后复跑，与 P3 同一轮）。
- **未做真机冒烟**：五个工具尚未在真实页面逐项验证；未部署，扩展仍 0.43.0。

### 已知边界

- Debugger 只在 domain 开启后才产生 `scriptParsed`，有界窗口不是完整脚本列表；跨源 iframe、worker 脚本需单独处理。
- `browser_dom_snapshot` / `browser_framework_tree` 只覆盖主 frame；跨源 iframe 是独立文档。
- 事件监听不穿透 shadow root；监听器列表是接线证据，不是业务动作必然发生的证明。
- source map 依赖页面实际声明 `sourceMappingURL`；生产包常缺失，不得把 `not_found` 当作「没有源码」的结论。

## 2026-11-16 接手增量（P1，工作树）：本地 OCR / 视觉 / Canvas 文字感知

触发：继续 0.43.0 P0 之后的 P1，补齐 canvas、图片、视频等「DOM 不可见」文字的只读感知，并保持 Pixel 证据与写权限分离。

### 交付内容

- **Windows 本地 OCR 脚本**：新增 `scripts/windows-ocr.ps1`，使用 Windows.Media.Ocr，无权重、无网络、无 API key。脚本解析可用语言（精确或唯一前缀），检查 `OcrEngine.MaxImageDimension`，输出压缩 JSON：`language / requestedLanguage / availableLanguages / width / height / lines[{text,x,y,width,height,words[]}]`；错误码区分 `ocr_runtime_unavailable`、`ocr_language_unavailable`、`ocr_engine_unavailable`、`image_too_large`、`ocr_failed`。固定使用 Windows PowerShell 5.1（PowerShell 7 的 WinRT 投影不可靠）。
- **OCR 适配器**：新增 `src/ocr-adapter.js`。只接受 PNG；直接解析 IHDR 得到截图尺寸并与 OCR 输出尺寸比对，不一致即 `ocr_dimensions_mismatch`。截图以 0600 写入 `stateDir/ocr-tmp`，在 `finally` 中删除（3 次重试），6 小时以上残留文件惰性清理；`cleanup.tempFileRemoved` 可机读。坐标换算：像素 ÷ (`image.width / viewport.width`, `image.height / viewport.height`) → CSS 视口矩形；中心点 → 0..1000。缺视口时保留像素框、rect/point 为 null。行数 ≤400、每行词 ≤40、文本 ≤20000 字符，并分别报告 `truncation.lines / wordsPerLine / text`。识别失败不回显 stdout，避免识别文本泄入错误日志。Windows OCR 在汉字间插空格，适配器只压紧「相邻汉字之间的空格」，其他空格保留，并返回 `textNormalization` 说明。
- **只读 OCR 工具**：新增 `src/ocr-tool.js` 与 `browser_ocr`（service-local，不新增扩展分支）。先 `browser_screenshot`，再 best-effort `browser_debug` 取视口；截图等待/拒绝/阻断会原样传播且不启动 OCR；成功但视口不可读时降级为 `status:"partial"`、`reason:"viewport_unavailable"`，文本仍返回。结果固定 `noRefs:true`、`actionSafety`、`contentTrust`、`scope`（仅当前视口像素），`nextStep:null`，并给出 `recommendedNextAction`：用 `browser_prepare_coordinate` 验证 `line.point`，写操作走 `browser_action_verified`。每个子读都经 `call()` 重新治理，OCR 不能成为绕过 `browser_screenshot` 策略的侧门。
- **本地 SQL**：`src/local-store.js` 新增 `ocr_runs`（状态、provider、语言、行数、图像尺寸、是否截断、耗时），schema_version 2，保留 `retention` 条并在每 50 次运行裁剪。识别文本、URL、查询词、截图、Cookie、凭据均不入库；`LOCAL_STORE_EXCLUDED` 明确包含 `recognized OCR text`。
- **能力引导**：`browser_capabilities.perception.ocr` 改为 `available_local`，写明能力、依赖、隐私、覆盖与「无 ref」边界；`canvas` 工具补 `browser_ocr`；`locator-resolver` 的 `not_found` 建议增加 OCR 路线。`capability-guide.js` 新增 `ocr-or-image-text` 意图（图片/画布/截图文字、OCR、text in image），置于定位意图之前；`read-or-locate` 的 fallback 增加 OCR；`FOCUS_POLICY.backgroundSafeTools` 收录 `browser_ocr`；`priority-engine` 读列表与 `tool-index` 读组同步；工具索引仍保持 3500 字节预算内（实测 3457 字节）。
- **文档**：`AGENTS.md`、`skills/ai-browser-bridge/SKILL.md`、`README.md`、`docs/AGENT-FIRST-STRATEGY-2026.md`、`docs/OPEN-SOURCE-CAPABILITY-RADAR.md`、`docs/FALLBACK-CHANNELS.md`、`docs/PRODUCT-ROADMAP.md` 同步 OCR 的用法、隐私与覆盖边界。

### 验收状态（接手必复核）

- 定向测试：`node --test --test-concurrency=1 test/ocr-adapter.test.js test/ocr-tool.test.js test/capability-guide.test.js test/perception-contract.test.js test/local-store.test.js test/tool-index.test.js` → 52/52。
- 新增 `test/ocr-adapter.test.js`（PNG 校验、CSS/0..1000 映射、越界裁切、缺视口、成功清理、语言不可用、超时、非 PNG、垃圾 stdout 不回显、尺寸不一致、截断、残留清理、汉字间距压紧）与 `test/ocr-tool.test.js`（成功元数据、partial、waiting 传播、denied 传播、无效截图、adapter 异常、空结果、路由透传）。
- 全量 `npm test` → **976/976**（exit 0，版本 0.43.0，约 128s）。
- 部署（经白名单 `build_restart`）：服务从 buildId `fc9e2322…` 重启到当前源码 buildId `ee3d1f48…`，`upgrade-check ok:true`，扩展仍 0.43.0 且已连接。
- 真实页面 OCR 冒烟（只读，tab 663195857 FlagOS 赛事页，后台 `visibilityState:"hidden"`）：`browser_ocr {language:"zh-Hans-CN",maxLines:8}` → `status:"success"`、`ok:true`、`availableLanguages:["en-US","zh-Hans-CN"]`、图像 3840×1823、视口 2560×1215、`scale:1.5`、8 行、`coordinatesAvailable:true`、`cleanup.tempFileRemoved:true`、`ledgerRecorded:true`；截图 sideEffects 为 `hidden_tab_frames_forced_for_capture`，未激活窗口。
- MCP 客户端仍是本会话启动时的旧工具清单，`browser_ocr` 尚未出现在 `mcp_list` 中；服务 `/tools` 与 CLI `call browser_ocr` 已验证可用。需宿主重连/重启 MCP 服务后才能经 MCP 调用，属于客户端 schema 缓存，不是服务或扩展缺失。

### 已知边界

- OCR 只覆盖**当前视口内已绘制**的像素：滚动区外、未绘制内容、跨源 iframe 内文字不在结果中；空结果不是「页面无文字」的证据。
- OCR 不返回 DOM ref、角色或可点击性证明；`line.point` 必须先经 `browser_prepare_coordinate`，写操作必须走 `_verified`。
- 当前只有 Windows.Media.Ocr 一个 provider；多 provider 插拔、markdown 输出、`modelVersion`、非文本 `browser_visual_elements` 未实现。
- 汉字间距压紧只处理「两个相邻汉字之间」的空格；其他语言/标点间距保持原样。

## 2026-11-16 接手增量（0.43.0）：统一感知契约、只读 browser_locate 与本地元数据账本

触发：用户要求把「解析/感知/定位元素」的各种途径统一补齐，让强弱 Agent 都能被项目能力引导着正确操作，并允许加入本地 SQL 库提升健壮性；同时要求项目内 skills 等引导文件覆盖这些选择。

### 交付内容

- **统一候选契约**：新增 `src/perception-contract.js`。四种读策略（`semantic-dom` 12 / `accessibility` 10 / `shadow-dom` 8 / `text-match` 6）产出同一种 `TargetCandidate`：`score` 为确定性整数排名，`basis` 写明命中的依据（exact_text / prefix_text / contains_text / semantic_control 等），并携带 `actionability`、`covered`、`disabled`、`visible`、`sources`、`ref`。同一节点跨策略合并（矩形重叠 ≥90% 且标签包含）保留全部来源与单一 ref；跨 frame ref 恰好装饰一次 `@frameN`。契约不含模型、概率或不可解释的 confidence。
- **状态语义封闭**：`status` 只允许 `found / ambiguous / partial / inconclusive / not_found / unavailable / blocked`。`found` 要求单个可用 ref 且分数 ≥45，或分数 ≥70 且领先第二名 ≥10；存在多个可用候选即 `ambiguous`。`not_found` 只在所有已搜索范围完整时成立；存在截断、未搜索、某路报错或连接不可用时只能是 `partial` / `inconclusive` / `unavailable` / `blocked`。只有 AX 证据而无 ref 时降级为 `ambiguous`（完整）或 `partial`，reason `accessibility_match_without_ref`。
- **只读定位工具**：新增 `src/locator-resolver.js` 与 `browser_locate`（service-local，不需要扩展分发）。先 `browser_frames`，再语义 `browser_find_element`，按需 `browser_find_text`（多 frame 或强匹配缺失时覆盖全部 frame）、`browser_shadow_tree`，最后可选 `browser_ax_snapshot`（仅证据，`maxNodes` 有界）。返回 `frames`、`selection`、`ref`、`candidates`、`coverage`、`strategyHealth`、`refLifetime`、`verifiedWriteContract`、`recommendedNextAction`；`nextStep` 固定为 `null`，避免通用 next-step 逻辑把 `found` 当成失败再劝一次 `browser_read`。治理顺序不变：locate 在 `policy.evaluate` 之后执行，每个子读仍经 `call()` 二次治理。
- **本地 SQL（仅元数据）**：新增 `src/local-store.js`，使用 `node:sqlite` 的 `DatabaseSync` 打开 `.local/bridge.db`。schema 只有 `meta`、`locator_runs`、`locator_strategy_health`；不建页面正文、URL、查询词、元素标签、截图、Cookie 或凭据列，调用方多传的 query/url/label 会被忽略。每 50 次运行按 `retention`（默认 500）裁剪。缺 `node:sqlite`、文件打不开或目录不可写时降级为 `available:false`，异常被捕获，绝不改变定位判定。`browser_capabilities.perception.localStore` 暴露状态、作用域与排除项。
- **能力矩阵如实标注**：`browser_capabilities.perception` 列出 `semantic-dom` / `accessibility` / `shadow-dom` / `text-match` 的可用范围，并把 `ocr` 标为 `not_implemented`（P1 已改为 `available_local`，见上节）、`canvas` 与 `source` 标为 `partial`，写明截图+坐标、canvas 无 DOM 子节点、source map/事件监听盘点尚待补齐等真实边界。
- **弱 Agent 引导**：`capability-guide.js` 新增 `locate-target` 意图（「元素定位不了」「找不到提交按钮」「which element should I click」等），把 `browser_locate` 放在读工具首位并标记后台安全；`tool-index.js` 的读组与 `priority-engine.js` 的读列表同步收录。`skills/ai-browser-bridge/SKILL.md`、`AGENTS.md`、`AGENT-QUICKSTART.md` 写明状态必须按字面使用、`coverage.complete:false` 禁止断言不存在、AX-only 需二次解析，以及本地 SQL 的元数据边界。

### 验收状态（接手必复核）

- 全量 `npm test` → **954/954**（exit 0，0 fail，约 129s，版本 0.43.0 下执行）。
- 新增定向：`node --test --test-concurrency=1 test/perception-contract.test.js test/locator-resolver.test.js test/local-store.test.js test/tool-index.test.js` → 29/29。
- 引导与桥：`node --test test/capability-guide.test.js test/bridge.test.js` → 40/40；其中断言服务断连时 locate 返回 `unavailable`/`extension_disconnected`、`selection:null`、`candidates:[]`、`nextStep:null`。
- 版本四处同步 0.42.3 → **0.43.0**（package.json、package-lock 顶层与 `packages[""]`、extension/manifest.json；`src/version.js` 从 package.json 读取）。
- 未经扩展执行：`browser_locate` 由服务端编排现有读工具，`extension/worker.js` 无新增分支；`tool-index` 3500 字节预算测试保持通过。
- 部署（2026-11-16 04:33–04:37Z，均经白名单）：`build_restart` intent `8901256b…`，服务以 0.43.0 启动（pid 57936，buildId `4377d0a4…`）；随后冒烟发现 coverage 漏洞并修复，再次 `build_restart` intent `818dd31d…`，最终 pid 50624 / buildId `fc9e2322…`。两个宿主均经 `chrome.runtime.reload` 自重载至 0.43.0（`foregroundTaken:false`，未开 tab、未抬窗口），`doctor ok:true`。
- 真实页面冒烟（只读，tab 663195956）：`browser_locate {query:"购买资源包"}` 返回 3 个候选、`selection:null`；首轮暴露 `coverage.complete:true` 与 `text_scan_truncated` 自相矛盾，修复后为 `status:"partial"`、`coverage.complete:false`、reasons 保留 `frame_text_search_incomplete` / `text_scan_truncated`。`strategyHealth` 第二轮读到 semantic-dom/text-match/shadow-dom 各 1 次运行。
- 部署后复验：`heartbeat --no-remediate` → `verdict:"clean"`、`findings:[]`、`provenClean:true`；`npm run test:focus` 25/25；`npm run test:background` 51/51（OS 前台仍为 Qoder，Chrome 焦点/窗口状态未变）。
- 发布提交 `4804938` 已在本地 main；未推送远端、未创建 tag/Release（等待用户明确指令）。
- 未启 Playwright/CDP 网关，未读 Chrome profile / Cookie / Login Data / Local State，未改 `browserTarget`。

### 已知边界

- OCR 已在 P1 接入（Windows.Media.Ocr 本地后端），但只覆盖当前视口内已绘制文字，且不返回 ref；多 provider 插拔与 canvas 非文本视觉元素仍未实现。
- `source` 感知仍是部分覆盖：`browser_debugger` 能看运行时脚本/断点/调用帧，但 source map 走读与事件监听器盘点尚未实现。
- 本地 SQL 是路由参考，不是页面事实来源；不得用历史成功率替代当前观察。
- `browser_locate` 不执行动作，不绕过 planned/policy 治理，也不改变任何现有写工具的门禁。


## 2026-11-15 接手增量（0.42.3）：不可归因退出、wrapper-shell 守卫与面板声明语义

触发：用户要求对 0.42.2 遗留的三条边界「详细调查根因并永久解决」：
（1）回归窗口内旧进程退出原因未取证；（2）wrapper-shell 父进程场景不武装守卫；
（3）`none_recorded` 是「无证据」而非「面板已清空」。证据与完整记录见
[docs/ITERATION-20261115-0423.md](ITERATION-20261115-0423.md)。

### 交付内容

- **可归因退出（生命周期账本）**：新增 `src/service-lifecycle.js`，将
  `service_started` / `shutdown_requested` / `service_exited` / `service_fatal` /
  `restart_intent` / `restart_intent_cancelled` 追加写入 `.local/service-lifecycle.jsonl`
  （2MB 轮转）。启动时 `summarizeLifecycleBeforeStart` 把上一次运行分类为
  `planned_restart` / `crash` / `signal_shutdown_unattributed` / `clean_exit_unattributed` /
  `unrecorded_exit` / `first_start` / `running`，并出现在 `/status.startup.previousExit`。
- **信号前意图**：心跳的 `build_restart` 在发出 SIGTERM **之前**写入 `restart_intent`
  （`intentId` 即 actionId，含 pid/方法/原因/运行与磁盘 buildId）；派发失败或异常写
  `restart_intent_cancelled`。`node src/cli.js service-history [--limit N]` 回放账本；
  `node src/cli.js processes` 附带 `lifecycle` 摘要。
- **新告警规则**：心跳发现 `crash` / `unrecorded_exit` / `signal_shutdown_unattributed` 且
  发生在 24h 窗口内时给出 `service_exit_unattributed`（warn，report-only，不自动重启）。
- **wrapper-shell 守卫（祖先链锚点）**：`src/mcp-parent-guard.js` 改为沿
  `Get-Process.Parent`（PowerShell 7，本机实测 825ms）向上跳过 shell/launcher 与会话根
  （qoder、code、explorer 等），锚定第一个稳定祖先的 `pid + 创建时间`；身份读不到时进入
  passive（`anchor_identity_unverifiable` / `process_chain_unavailable` / `no_stable_ancestor`），
  绝不误判孤儿。adapter 注册表与 `processes` 暴露 `guard.mode/anchor/chain/reason`。
- **面板声明语义**：新增 `src/extension-error-claims.js`。工具返回 `claims`
  （`basis`/`panel`/`journal`/`overall`/`cleanClaim`/`note`）：只有「面板读取为空 **且** 审计日志
  无错误」才 `cleanClaim:true`；仅查日志时 `panel:'not_inspected'`，永远不会被当作干净。

### 验收状态（接手必复核）

- 全量 `npm test` → **930/930**（exit 0，0 fail，约 161s，版本 0.42.3 下执行）。
- 定向套件：`node --test test/service-lifecycle.test.js test/extension-error-claims.test.js
  test/mcp-parent-guard.test.js test/heartbeat.test.js` → 60/60。
- 真实链探测（本机）：`bash.exe ×3 → qoder.exe`，锚点 pid 132968，825ms。
- 版本四处同步 0.42.2 → **0.42.3**；发布提交以 `git log` 为准。
- 部署（2026-11-15 11:00Z，均经白名单）：`build_restart` 先写 intent
  （actionId `50daff92-81c6-4d07-8664-31c383283798`），服务以 0.42.3 / buildId
  `548eb51e…` 启动（pid 104788）；两个宿主扩展重载 `verified:true`
  （`f98d35a0…`、`43ccfe36…`）；`doctor ok:true`、心跳 `findings:[]`。
- 部署后面板读数：`action:"read"` → `journalState:"none_recorded"`、
  `panelState:"not_inspected"`、`overall:"unknown"`、`cleanClaim:false`。

### 已知边界

- 账本只能证明「本服务自己记录到的」退出；账本文件被外部删除后的首次启动记为
  `first_start`，不追溯。本次部署的旧服务运行在账本之前，故 `previousExit` 为
  `first_start`，但 `restart_intent` 已先于启动落盘。
- `signal_shutdown_unattributed` 只表示「无意图的 SIGTERM/SIGINT」，不指认发送者；
  账本记录的是证据，不是归责。
- 祖先链探测依赖 PowerShell；两者都不可用时守卫进入 passive，仍以注册表可见性为准。
- 部署时存活的一个 adapter 早于守卫最终构建，仍显示 `process_chain_unavailable`；
  新进程会按新链武装，旧进程不会热更新。
- 未启 Playwright/CDP 网关，未读 Chrome profile / Cookie / Login Data / Local State，未改 `browserTarget`。

## 2026-11-15 接手增量（0.42.2）：三条诚实边界根因修复、进程治理与优先级调度

触发：用户要求把 0.42.1 的三条诚实边界「详细调查根因并永久解决」，并同时治理 MCP/守护进程生命周期、
强化多 agent 优先级调度、评估 REA 与自带运行时、回答常驻形态。范围与证据见
[docs/ITERATION-20261115-0422.md](ITERATION-20261115-0422.md)。

### 交付内容

- **错误列表不再依赖窗口**：新增 `src/extension-error-journal.js`，默认从 `logs/audit.jsonl` 给出
  `errorJournal`（`errors_present` / `none_recorded`，`panelInspected:false`）。`browser_reload_extension`
  默认不打开、不激活 `chrome://extensions`；只有 `clearErrors:true` 才后台打开并用 UIA 清理，
  清理未成功才 `partial:true`。`no_chrome_window` 不再把结论压成「未知」。
- **同长度变更可证**：页内 MutationObserver 维护单调修订号，回执 `changed` 纳入修订变化；修订号不入重复键。
- **父进程守卫**：`src/mcp-parent-guard.js` 双因子武装（父名可读且非 shell/launcher），名字不可读三次后
  解除武装；探测优先 `pwsh`/`powershell`（本机 `tasklist /FI` 实测超 8s）。`node src/cli.js processes`
  为 report-only 清单；`scripts/watch-service.ps1` 写 `.local/watchdog.pid`。
- **读快车道**：每宿主 2 路只读并行（不同 tab），写等待本宿主读排空，同 tab 互斥，跨宿主独立；
  `queuePriority`（-100..100）+ aging + 公平奖励，短任务快车道、长任务不饿死；服务持有任务，
  调用方超时不撤回。
- **运行时预检**：`node src/cli.js runtime` 报告 Node ≥22 与可选 npm/pwsh/powershell/python/go/rustc/rea；
  REA 为 Node/MIT 可选 MCP peer，不内嵌、不作运行前置。
- **常驻形态**：维持按登录用户的 service + watchdog + per-client adapter + extension；不做 Windows 服务
  （Session 0 无法驱动交互桌面），不新增常驻进程。

### 验收状态（接手必复核）

- 全量 `npm test` → **910/910**（exit 0，0 fail，约 137s）。
- `node src/cli.js processes` → 服务 + 5 条 adapter 记录（2 条存活，父名 `codex.exe`），report-only；
  `node src/cli.js runtime` → 全部可选运行时存在，无建议。
- 版本四处同步 0.42.1 → **0.42.2**；两个宿主已重载为 0.42.2（`focusRequired:false`、
  `foregroundTaken:false`、未打开页签），心跳 `clean` + `provenClean:true`；部署后
  `test:background` **51/51**，前台窗口与 Chrome 焦点不变。服务监听 PID 25684（`src/server.js`），
  `doctor ok:true`。发布提交以 `git log` 为准。

### 已知边界

- wrapper-shell（父进程是 shell/launcher 且已退出）无法证明真实客户端，守卫按设计不武装，注册表仍可见。
- `none_recorded` 是「无证据」，不是「面板已清空」；清理面板需要单独的 `clearErrors:true` 调用。
- 未启 Playwright/CDP 网关，未读 Chrome profile / Cookie / Login Data / Local State，未改 `browserTarget`。

## 2026-11-15 接手增量（0.42.1）：后台优先、零抢焦点与高并发实测

触发：用户要求高并发下稳定，且 Chrome 在后台、人类正在操作其他软件时，自动化不得抢屏幕或打断人。
获得「开发和检验期间完全授权更新重载扩展」的当次授权；本轮据此重载了两个宿主并在最小化窗口上做了实测。

### 交付内容

- **隐藏文档指引纠偏**：`extension/page.js` 的 `throttledInfo` 原先把「用 `browser_windows_control`
  激活窗口再写」当作建议，与本项目的前台契约冲突。现改为有界超时 + 重新观察，明确 DOM/CDP 在后台照常工作，
  且 rAF 不触发、定时器节流、CSS 离场动画可能永不结束。
- **后台并发实测**：新增 `test/background-concurrency.js` / `npm run test:background`。3 个后台 tab
  （`active:false`）、30 路混合并发（读数/查找/健康/截图/填表/点击）、同 tab 突发写（6 读 + 普通重复写 +
  `allowRepeat:true` 写）。断言逐 tab 无串扰、重复抑制为安全拒绝、`allowRepeat:true` 可派发；
  结束时用 PowerShell 读取 OS 前台窗口 identity 与 Chrome 窗口 `focused/state`，断言前后不变。
- **静态回归**：`test/browser-diagnostics.test.js` 锁定隐藏文档指引不得包含抢焦点话术，并校验
  `test:background` 接线、前台探针存在、脚本内不出现 `active: true`。
- **文档**：`docs/FALLBACK-CHANNELS.md` §7 后台优先与前台预算；`AGENTS.md` Background-first 契约；
  `README.md` 版本、升级指南与能力条目；`CHANGELOG.md` 0.42.1。

### 验收状态（接手必复核）

- `npm run test:focus` → **25/25**，Chrome 窗口最小化且未聚焦。
- `npm run test:background` → **51/51**；OS 前台窗口前后均为
  `{"handle":3541526,"pid":113140,"process":"Qoder"}`，Chrome 窗口保持 `minimized / focused:false`。
- 全量 `npm test` → **890/890**（exit 0，0 fail，约 170s）。
- 版本四处同步 0.42.0 → **0.42.1**；提交 `e031bc7`。
- 部署后状态（本机）：服务重启到 buildId `ca4fe48f…`，两个宿主（系统 Chrome `h-0b47…`、
  ChatGPT 内嵌 `h-b76b…`）均重载为 0.42.1（`focusRequired:false`，无窗口/按键/前台请求），
  心跳 verdict `clean`、`hostCount:2`、无 findings。
- 部署后复验：`test:background` **51/51**（OS 前台保持 Qoder，Chrome `maximized/false`），
  `test:focus` **25/25**。扩展错误列表因 Chrome 无可达窗口仍为 `unknown`（非干净，未重试）。

### 已知边界

- 重复抑制指纹不读取输入值；页面可见变化但指纹未变时仍可能返回 `duplicate_suppressed`，
  此时显式 `allowRepeat:true`，不要把它当失败自动重放。
- 前台动作仍然是显式白名单：`browser_history activate`、`browser_extension_errors open`、
  `browser_windows_control focused:true`、剪贴板/UIA 的 `allowFocus:true`。常规任务前台变更应为 0。
- 未改 `browserTarget`，未启动 Playwright/CDP 写入网关，未读 Chrome profile / Cookie / Login Data / Local State。

## 2026-11-15 接手增量（0.40.0 → 0.42.0）：多宿主路由、错误列表只读判定与使用遥测

本轮由 qoder 在 AEP 协作区完成，认领 `0420-*` 五项后已全部 `done` 并释放。提交：
`d8307b0`（0.40.0 文档接管）、`5e75376`（0.41.0 P0：adapter 注册表、CDP 只读探针、Playwright 门禁）、
`030a2bc`（0.42.0 功能集）、`62c7101`（read 分支作用域修复）、`7d0f40a`（心跳持久化 usage）。
`main` 领先 `origin/main` 3 个提交，**未推送**。

### 0.42.0 交付内容

- **默认宿主纠偏**：`src/host-registry.js` 新增 `recommendHost`；`hostKindObserved` 在握手时从
  socket owner 固化，瞬时 owner 查询失败不再翻转默认目标。`browser_hosts` 返回
  `recommendedHostId / defaultHostId / selectionRequired / selectionConfidence / selectionReason`；
  无 `hostId` 的命令跟随 `defaultHostId`，显式 `hostId` 永不迁移。真机：系统 Chrome
  `h-0b47…`（generic，rank 10）为默认，ChatGPT 内嵌 `h-b76b…`（`agent_embedded`，rank 100）仍可显式到达。
- **扩展错误列表只读判定**：新增 `scripts/read-extension-errors.ps1` 与 `src/extension-errors.js`，
  `browser_extension_errors action:"read"` 返回 `state: errors_present | empty | unknown`，**绝不点
  Clear all、绝不派发按键**；`empty` 必须同时满足地址栏核验、文档可读、无 Clear-all。真机曾实测
  `empty`（0 条目、clearButtonPresent=false、addressVerified=true）。之后无可见 Chrome 窗口时如实返回
  `unknown`，不当作干净；按契约也不为重试去打开扩展设置页。
- **使用遥测**：audit 行携带 `hostId`；`node src/cli.js usage --hours N` 输出按工具/宿主的
  p50/p95/max 与错误计数；心跳快照与 JSONL 行持久化 1 小时 usage 摘要（真机行已验证含
  `commandRecords` 与 `byHost`）。
- **文档**：`docs/MULTI-HOST-TARGETING.md`、`docs/FALLBACK-CHANNELS.md`、`docs/USAGE-TELEMETRY.md`、
  `docs/AGENT-FIRST-STRATEGY-2026.md`、`docs/OPEN-SOURCE-CAPABILITY-RADAR.md`、`docs/PRODUCT-ROADMAP.md`
  的 2026-11-15 段。CSDN 现场报告已脱敏后提交。

### 验收状态（接手必复核）

- `npm test` = **888/888**（单次全量）；`node src/cli.js heartbeat --no-remediate` 显示
  `runningBuildId === diskBuildId === f80c613d…`。
- 服务 0.42.0 已重启到最终构建；**扩展宿主仍是 0.41.0**，心跳 verdict 因此为 `critical`
  （唯一发现 `version_skew`）。扩展重载需要当次明确授权，本轮未做。
- 已知待决：Qoder MCP 仍缓存 0.41.0 的 `browser_extension_errors` schema（只有 `open`），需宿主重连/重启后
  才能经 MCP 调用 `read`；CLI 直连服务已验证可用。
- 雷达后续（未实现）：OCR 多 provider 插拔（当前已实现 Windows.Media.Ocr 本地后端；Indra 权重为 OpenRAIL-M，不可内置分发）、
  `browser_visual_elements`、`browser_read mode:"main"`、弱 agent 引导扩展。

## 2026-11-03 接手增量（0.29.0）：一次真实登录暴露的 7 个缺陷

输入是一次**真实登录失败**的复盘：调用方拿着正确密码，做了 9 次 observe、3 次误判，最后破坏了浏览器已填好的密码配对。
这七条在 624 条单测全绿时都还在，共同点是**单测自己构造结果对象，从不向页面要一个 ref**。

### P0：`secret:true` 那条文档承诺的路径不可达

- `browser_observe` 报 `elementCandidates:32 / elementsReturned:12`，密码框在被丢掉的那 20 个里；`browser_find_element(query:"密码")` → `found:false`。
  唯一为密码框发 ref 的是 `browser_login_state`，所以「browser_fill + secret:true + passwordFields 里的 ref」没有任何常规读路径能走到。
- 代价链：改用 `clipboard_write` + `Ctrl+V` → 报告 `verified:true`、页面 `value:null` → 无法判断 → 三次误判 → 把用户名改成手机号，
  破坏浏览器保存的「用户名+密码」配对 → 两次被拒。
- 现在：`browser_read`/`observe`/`find_element` **为密码框发 ref**，`value:null` + `valueLength` + `hasValue` + `secret:true`；
  `browser_key` 回读 `focusedElement`（长度，不取值）；密码框上的普通 fill 抛**指名 `secret:true`** 的错误，并配 `password_needs_secret_fill` 规则给出不带值的下一步。
- `[data-ai-private]` 仍是硬排除：长度也会泄漏。`browser_click` 上的同类拒绝**不改消息**——指向 fill 是错误方向。

### P1：ref 不是一次性的，`maxChars` 也不是

- **ref 生命周期**：有效性由**元素指纹**在每次使用时判定，与快照 uuid 无关。所以元素列表完全相同时**复用快照**：
  `sameAsPrevious:true` / `refsReusable:true` / 前缀不变 / 旧 ref 仍可用。列表一变才铸新快照。
  真机：两次连续读 → 同 snapshot、同 ref，第一次的 ref 在第二次读之后仍能 fill。
- **observe 预算**：`extension/observe-budget.js`（纯函数）把预算作用于**整个 payload**，`sections` 可以少要。
  削减顺序按「最不能失去」排：`geometry` → debug 大列表 → 散文/诊断 → 整个 debug → elements（40/15/5/0）→ text → `notices` → 常量串。
  真机（全量 3241）：`1200` → 1163 且保留 elements；`16000` → 12971；`150` → 395 + `budgetExceeded:true`（地板是页面身份元数据）。

### P2/P3

- `changed:false` 加 320ms settle 再测，仍不变标 `pending:true`；真机无副作用按钮：`changed:false, settledMs:320, pending:true`。
- `browser_wait` 支持 `ms` 纯延时（`tabId` 是唯一必需参数）；返回 `waitedMs` 并明说「延时不是页面已稳定的证据」。
- `browser_read` 新增 `notices`（可见 alert/toast/表单错误，去重、上限 5）。真机被拒登录 →
  `[{role:"alert", selector:"div#msg", text:"用户名或密码错误"}]`，不必再 diff 7 个字符。
- `emptyMount` 在 `readyState === 'complete'` 时先提示「重载当前 URL，看是否落到登录页」（SPA 会话过期的真实原因），仍在加载才说 hydration。

### 复查方法（0.29.0）

- 夹具 `.local/login-fixture.mjs`（gitignored，`node .local/login-fixture.mjs` → `127.0.0.1:19556`）：
  用户名/密码/登录 + 一个**无副作用按钮**（用于 `pending`），错误以 `div[role=alert]` 出现。
  脚本 `.local/verify-029.mjs <tabId>` 与 `.local/verify-029b.mjs <tabId>` 逐条打印证据。
- 断言要点：密码框 `value` 必须是 `null` 而 `valueLength` 是真实长度；`browser_read` 的 JSON 里**不得出现密码明文**；
  连续两次读的 `snapshot`/`ref` 必须相同；`observe.payloadChars <= maxChars`（达不到时必须带 `budgetExceeded`）。
- **改 page.js 或 worker.js 后必须 `browser_reload_extension`**，否则跑的是旧 worker，新字段一律看不到。

## 2026-11-02 接手增量（0.27.0）：把实战反馈的 11 项缺口补上

输入文档：`docs/CAPABILITY-GAP-ANALYSIS-2026-11-01.md`（一次真实会话的复盘，111 个工具、读侧全通）。
结论是「卡点集中在写和省的」，这一版逐条落地。**新增 3 个工具（111 → 114）**。

- **写闭环（§1）**：`browser_prepare_request`（服务本地，纯静态分析，`dispatched:false`）+ `browser_replay_request.verify`。
  `verify` 只允许 GET/HEAD（验证是轮询的，写方法会在每次重试时重发变更），指针**在页面内**解析（响应常超过预览上限），
  `matched:false` 是判决不是超时且 `retryable:false`。`reversible` 只出 `false` 或 `null`——能否撤销是服务器属性。
  路径用**段匹配**而非子串：`/reset-tokens-report` 不该被判成 reset 端点，否则警告泛滥 → agent 脱敏 → 真危险操作失去警戒。
- **读请求不再装成写（§2/§3）**：拆出 `browser_fetch`（只 GET/HEAD/OPTIONS + 只同源 ⇒ 免确认）。免确认靠**结构窄化**，
  不靠文案；服务侧另有 `fetch_method_not_read_only` 门，不依赖 schema。跨源 → `fetch_cross_origin_denied` + 两个 origin。
- **省（§4/§5）**：`verbosity:"terse"` 真机 2179 → 604 字节（-72%），规则是「只删不带判决的字段」，且**拒绝分支也适用**；
  `browser_tool_index` 3117 字节 / 11 分组覆盖 114 个工具（对照 68.6 KB 全量）。
- **§6 fill 持久化**：dispatch 后 settle 再读，返回 `persisted`/`refStillValid`/`settleMs`/`settleMode`。secret 分支同样带
  `persistence` 但 `observedLength:null`。
- **§7 未渲染**：零命中时 `notRendered`（可滚动容器 + `screensBelow` + 指向 `browser_scan_overlays`）；没有容器就**不返回**。
- **§8 遮挡**：`status:"covered"` + `coveredBy`（含 `dismissPath`，标为启发式）+ **必须一起说 ref 一次性**。
- **§9 参数**：别名在 `validateCall`（三个入口的唯一漏斗）归一；冲突显式拒绝 `Conflicting arguments`。
  `selector`→`query` **故意不做**（会搜字面量然后报「没找到」，诚实的报错好过自信的空答案）。
- **§10/§11**：`browser_tabs` 加 `origin`/`urlContains`/`titleContains`/`fields`/`limit`，无过滤时**原样返回数组**（不改契约），
  有过滤时带 `browserTotal`；`browser_read` 增加空挂载诊断。

### 真机验证发现的 4 个缺陷（单测 590 条全绿时都还在）

共同点：**单测自己构造的输入永远是对的**。

1. **`verify` 的指针没进表达式**：`buildVerifyExpression` 解构 `pointer`，spec 里叫 `jsonPointer` → 页面 `req.pointer` 为 undefined
   → `Cannot read properties of undefined (reading 'split')`，且被当成网络失败**轮询 30 次共 29.5 秒**。修法：参数名对齐 +
   指针在请求前解析（坏指针报 `pointerError`）+ `errorKind:'expression'` 的失败**一次就停**。已加「指针真的出现在生成源码里」的断言。
2. **`browser_fill` 在后台标签卡到 20s 超时**：等待用「两个 rAF + 一个 task」，而**隐藏文档不绘制、rAF 永不触发**。
   字段其实已填好，调用方却收到「outcome may be unknown」。现在按 `visibilityState` 跳过帧等待并与 250ms 定时器竞速，
   `settleMode` 报出是哪一种。真机：`persisted:true` / `settleMode:"timer_hidden_document"` / `settleMs:545`。
3. **`notRendered` 被 worker 的帧投影丢掉**：page 侧每次零命中都算出来了，`frameResults` 白名单重建对象时丢了它，
   于是 `find_element` 有、`find_text` 没有。**只在失败时出现的字段，正是投影最容易忘记的字段。**
4. **`browser_fetch` 的 `terse` 没生效**：`verbosity` 传进去了但 `fetchRequest` 从没用过，两个响应都是 2179 字节。

### 复查方法

- 夹具 `.local/verify-fixture.mjs`（gitignored，`node .local/verify-fixture.mjs` 起在 `127.0.0.1:19555`）：
  含 40 行虚拟列表（只渲染视口附近）、全屏 `aria-modal` 遮罩、计数器 API。它是「写」和「未渲染」的可测对象，不碰外部服务。
- 活浏览器回归 `test/browser-stress.js` 里 covered 的断言已改为读结构化结果（不再是 `assert.rejects(/Element is covered/)`）。
- 服务重启走看门狗：杀掉 `.local/server.pid` 里的 node，`watch-service.ps1` 10 秒内用新代码拉起（**不要**用 `stop.ps1`，
  它会写 `.local/service-paused` 让看门狗停手）。改扩展代码后必须 `browser_reload_extension`，否则 `doctor` 的
  `version-match` 会红。

## 2026-11-02 接手增量（0.28.0）：让弱 agent 被引导

0.27.0 解决「工具能不能做成」，这一版解决**一个不强的调用方能不能被引导着做成**。它失败的方式不是「工具不存在」，
而是「工具说不行，我不知道还能试什么」，然后重复同一个调用或自己发明一个。**新增 1 个工具（114 → 115）**。

- **`nextStep`（`src/next-step.js`）**：每个失败结果带一个可执行的下一步，或什么都不带。`kind` 是
  `wait`/`diagnose`/`retry_with_changes`/`escalate`/`stop` 的枚举，调用方不必解析英文。
  **`validStep()` 用 `TOOLS` 的 `inputSchema` 当裁判**——发不出的建议一律不发（这条不是洁癖：一条会被拒的建议，
  比没有建议更伤，因为它先教调用方「指南不可信」，再让他自己猜）。它**绝不能授予权限**：需要确认串的步骤
  携带的是门已经要求的那一个（`denyUnconfirmed` 现在回显 `confirmation`），绝不伪造。顺序即优先级。
- **抛错也要有下一步**：真机发现扩展抛 `Stale element reference` 时返回的是 400 + 一句裸文本，
  `stale_reference` 规则永远命中不了。现在 `call()` 同时挂 `.then` 和 `.catch`，`nextStepForError` 把消息映射回
  原因码（stale / timeout / disconnected / covered；**映射不到就沉默**），400 body 带 `nextStep`，
  `client.js` 不丢弃，MCP 的 `isError` 文本里带上（仍是 `isError:true`，只是 payload 变成可解析的）。
- **回执（`extension/receipt.js`）**：17 个动作类工具在动作前后各取一次页面指纹，回 `receipt.changed` 等字段。
  指纹**便宜且浅**（计数 + FNV-1a，无布局），且**绝不读输入值**（`hasValue` 而不是 `value`）。
  `changed:false` 的 note 明写「异步更新可能还没渲染，这不是失败证据」。
- **重复抑制**：去重键 = 工具 + tab + **动作前指纹** + 参数哈希。所以合法重复永不被拦；只有 `dispatched` 的动作
  进表；`allowRepeat:true` 在 schema 里（逃逸阀不能是隐藏字段）；`duplicate_suppressed` 是**拒绝**不是错误，
  审计记 `denied`，`nextStep.kind="stop"`。
  **真机缺陷**：ref 是 `<snapshot uuid>:<index>`，每次读都换 uuid，而「读完再点」正是我们教给 agent 的流程 ⇒
  原始 ref 让抑制在实际使用中永不触发（三次相同点击 = 三次派发）。现在 `duplicateKey` 剥掉快照 id 只留 index。
- **`browser_at`（`extension/state-digest.js`）**：同一 `browser_read` 通道的投影，**不是第二个读取器**
  （所以「摘要与读一致」是构造性成立）。真机重页面 **28582 → 1799 字节（-94%）**，动作 ≤8、文本 ≤420 字、
  `counts` 说清省了多少、`truncated` 明说这是样本。

### 真机验证发现的 4 个缺陷（624 条单测全绿时都还在）

1. **`browser_at` 撞 worker 白名单** → `Unknown command`：注册在 `src/tools.js`，却不在 `extension/worker.js` 的
   分发表里。`test/state-digest.test.js` 已加针对那一行的静态断言（`browser_transient`/`browser_popup` 曾同样栽过）。
   ⇒ **新增工具必须同时改三处：`src/tools.js`、`extension/worker.js` 分发表、`src/tool-index.js` 分组。**
2. **去重键含快照 uuid**（见上），单测自己构造 ref，永远看不到。
3. **抛错路径没有 `nextStep`**（见上）。
4. **`package-lock.json` 是第四处版本号**：`test/version.test.js` 抓到 `0.27.0 !== 0.28.0`。
   ⇒ 升版要改 **4 处**：`package.json`、`extension/manifest.json`、`package-lock.json`（顶层 + `packages[""]`）。

### 复查方法（0.28.0）

- `npm test` → 624 条；`node src/cli.js doctor` → 12/12、0 建议。
- `browser_at` 与 `browser_read` 的体积对比：`node src/cli.js call browser_at '{"tabId":<id>}'` 看 `counts`/`truncated`。
- 重复抑制：对**无副作用**元素连续点三次（每次前用 `browser_at` 重新取 ref），第二次起应为
  `duplicate_suppressed` + `dispatched:false`；加 `allowRepeat:true` 应恢复派发。
  ⚠ 必须用无副作用目标：这是真浏览器。
- 抛错路径：用一个伪造 ref（`11111111-2222-3333-4444-555555555555:9`）调 `browser_click`，
  400 body 应带 `nextStep.rule = "stale_reference"`。
- 本机已有夹具 `node .local/verify-fixture.mjs`（`127.0.0.1:19555`，gitignored）可当无副作用点击目标；
  不要为验证另起一个占用同一端口的服务。

## 2026-10-29 接手增量（0.25.1）：扩展 Errors 面板的噪音

- 用户贴出一屏红字（几十条 `ERR_CONNECTION_REFUSED` + `An unknown error occurred when fetching
  the script.`）。核查：审计日志里最新一条扩展错误是当天 10:29，之后没有任何新条目，服务
  `connected:true`。**红字是历史累积**，但面板本身被一件与缺陷无关的事填满了，这仍是缺陷。
- **硬事实：`new WebSocket()` 连接被拒时，Chrome 自己往 console 打一行错误，worker 无法捕获。**
  所以「重连时少打日志」做不到，只能**不构造注定失败的 socket**：连接前用 `fetch` 探端口，
  任何应答（含 401/403）都算在监听，探测失败则排下一次重连。
  - CSP `connect-src` 必须同时允许 `ws://127.0.0.1:*` 和 `http://127.0.0.1:*`。少了后者，
    探测被 CSP 拦、恒 false、扩展永远连不上，**失败现象会伪装成「配对密钥不对」**。
  - 探测带 1.5s `AbortController`：端口接受连接但永不应答时不能卡死重连循环。
  - 真机实测（函数体从源码读出直接跑）：`:19387` → true/27ms，关闭端口 → false/3ms，
    接受不应答 → false/1509ms。停服务窗口内审计新增 `WEBSOCKET_ERROR` **0 条**。
- `allFrames` 注入统一走 `injectAllFrames()`：不可脚本化页面返回
  `status:"blocked"` / `reason:"page_not_scriptable"` + 原始 message + nextAction，
  不再是 Chrome 那句 `An unknown error occurred when fetching the script.`。
  真机 `chrome://extensions/` 验证返回 `{"reason":"page_not_scriptable","message":"Cannot access a chrome:// URL","frames":[]}`。
- 538/538 测试（新增 `test/extension-connection.test.js` 6 条静态断言）、`doctor` 12/12。
- **排查顺序提醒（已写进 memory）**：扩展报 `ERR_CONNECTION_REFUSED` 先查端口监听，
  不要先怀疑配对密钥；`Errors` 面板里的历史条目需要手动 Clear all，连上后不会自动消失。
- **更新扩展后自动清错误**（用户明确要求）：`chrome.runtime.reload()` **不清**错误列表；
  `developerPrivate.deleteExtensionErrors` 只在 chrome://extensions 内可用；`chrome.debugger`
  对 chrome:// 直接拒绝（`Cannot access a chrome:// URL`）。因此新增
  `browser_extension_errors`（把 `?errors=<id>` 摆到前台并刷新）+ `scripts/clear-extension-errors.ps1`
  （同一进程内遍历 → 点 `Clear all` → 复查），由 reload 成功后自动调用。
- **0.26.0 把这条固化成「会成功」**：结论搬到顶层 `errorListCleared` / `errorList` /
  `errorListClearStep`（不再是 `extensionErrors` 里的旁注），未清干净时顶层带 `partial:true`。
  三处假成功已封死：窗口数≠1 不再 `skipped`（改由地址栏识别目标窗口）、固定 1800ms 等待改轮询
  （真机实测文档 5191ms 才可读）、`nothing_to_clear` 必须带 `documentVisible:true`。
  只有 `failed && retryable` 才重试，`uncertain` 绝不重放。worker 里的
  `errorsClearedBy:'chrome.runtime.reload'` 已删除——那是假证据。
- **推翻旧结论：`chrome://` 页面内容对 UIA 是可见的。** 原结论错在两处自限——
  `native-ui-snapshot.ps1` 跳过 Document 子树、`validateNativeSnapshot` 拒绝 Document 节点。
  两者现在都有 opt-in 开关（`includeDocuments`）。
- **Chrome 无障碍引擎按文档启用，且只在 UIA 客户端在线时保持。** 已加载页面永远只给
  86 个控件、0 个 Document；刷新后 113～162 个。⇒ 刷新与读取必须**同一进程**，
  分两次调用时第二次连接引擎已关闭。这是 `clear-extension-errors.ps1` 把整套动作写在一个
  脚本里的唯一原因，不是偷懒。**推论**：`browser_extension_errors` 里那次 `tabs.reload` 是为了让
  屏幕上的列表属于当前实例，**不是**为了让后续进程读得到。

## 2026-10-29 接手增量（0.25.0）：一闪而过和悬停才出现的 UI

- 用户问的是「tooltip / toast / alert / modal / popconfirm 的识别和操作兜底补齐了吗」。诚实答案
  是半个：`modal` 有 `browser_scan_overlays` + `browser_dismiss_overlay`，原生 `alert/confirm/
  prompt` 有 `browser_dialog`；**toast 读不到、tooltip 只有 hover 才存在、popconfirm 就是个普通
  按钮**。这三类各需要一种不同的工具，不是「再扫一次」能解决的。
- 2 个新工具（108 → 110），无新权限、无新确认串：`browser_transient`（只读时间线，
  `read`/`watch`/`clear`）、`browser_popup`（`probe`/`reveal`/`open`/`choose`）。`browser_popup`
  进了 `WRITE_TOOLS`，因为它的「确定」通常就是删除。
- **toast 的正解不是更快的扫描，是常驻记录**。扩展在 isolated world 装一个 `MutationObserver`
  （第一次触碰文档时启动，之后复用 `globalThis`），把提示**还在屏幕上时**记下来。真机：
  点按钮 → 等 2.6 秒（toast 1.5 秒已被移除）→ `read` 仍返回 `text:"保存成功：3 条记录已更新"`、
  `goneAt-firstSeenAt = 2451ms`、`preExisting:false`。
- **四个只有真机才暴露的坑**（每一个都改了代码）：
  1. `el.textContent = x` **是替换文本节点，不是 `characterData` 变更**。第一版只处理元素节点的
     `addedNodes`，于是所有 aria-live 区域一条都记不到。现在文本节点也沿 `parentElement` 找回
     被跟踪的 live region。
  2. **裸类名不是证据**：`[class*=message i]` 在聊天页命中每条消息气泡，必须同时满足
     `position: fixed|absolute` 才算瞬态。
  3. **`visible()` 的 per-call `WeakMap` 缓存跨了点击边界**：点击前问「这个 `display:none` 的
     popconfirm 可见吗」把 hidden 缓存下来，点击后再问还是 hidden ⇒ `open` 误报 `not_opened`，
     而 `browser_find_text` 明明看得到气泡里的字。修法是 `visible(el, fresh)` 加一条不走缓存的
     路径，`waitGone` 也用它（popconfirm 靠切 `display` 关闭，节点一直在，否则永远报
     `still-present`）。
  4. **「已打开的浮层」不能用节点集合判断**（popconfirm 从一开始就在 DOM 里，点击只加 class），
     也不能用**几何距离猜归属**（一个残留的 CSS tooltip 恰好挨着删除按钮，`open` 就返回了它）。
     现在只认 ARIA 的明确信号（`aria-expanded="true"` + `aria-controls` 指向可见元素），其余靠
     `opened` / `closed_by_click` / `unchanged` **如实报告点击改变了什么**。
- **tooltip 只能让真实指针去问**：合成 `mouseover` 不移动 CSS `:hover` 状态，所以 `reveal` 走
  CDP `Input.dispatchMouseEvent{mouseMoved}`，settle 后读新出现的浮层。真机：`.tip-trigger` 的
  `tooltipSources` 是**空数组**（CSS-only），reveal 后 `revealed[0].text` 拿到文案。另：tooltip
  常挂在 `<span>`/图标上，`browser_find_element` **不会给 ref**，所以 `browser_popup` 支持
  `selector`，`probe` 无参时列出全页 `tooltipCandidates`。
- **`extension/worker.js` 有一行显式的工具分发白名单**，新工具漏加就是真机 `Unknown command`，
  而 532 个单测全绿——单测看 `src/`，白名单在 `extension/`，没有测试同时看两边。所以加了
  `test/ui-surfaces.test.js`：直接读那行 `throw new Error('Unknown command')` 断言两个工具名都在；
  另有三条契约（schema `kind` 枚举 == `transientKind` 实际返回值、`action` 枚举 == page.js 分支、
  `browser_popup` ∈ `WRITE_TOOLS`）。
- **`watch` 会占用该 tab 的命令通道**（和 `browser_wait` 一样）。实测拿它当「点一下再等提示」会
  死锁式排队：watch 占队列 → click 排后面 → watch 超时后 click 才执行。工具描述里写死了顺序：
  **先派发动作，再读时间线**。
- 真机验收（Chrome 156，探针页 `test/fixtures/ui-surface-probe.html`，用任意静态服务器起在
  `127.0.0.1` 上再 `browser_open`）：toast 事后可查 ✓、aria-live 捕获 + supersede 链 ✓、`title`
  静态读取 ✓、CSS `:hover` tooltip reveal ✓、popconfirm `open`→`choose confirm`→
  `verification:{status:"gone"}` ✓、`watch` 捕获延迟 3 秒的提示 ✓。全量 **532/532**，`doctor` 12/12。

## 2026-10-29 接手增量（0.24.0）：撤掉「明确不加」清单

- 0.22.0 里那份「明确不加的权限及原因」被用户整条推翻：**能力没有边界、没有禁区，取舍交给接入
  的 agent**。判断标准随之改变——不再是「这个能力有没有坑」，而是「这个坑有没有写进返回值」。
- 权限 20 → 27：`offscreen` `clipboardRead` `clipboardWrite` `webNavigation` `nativeMessaging`
  `identity` `identity.email`。规矩不变：**每开一个权限，同版必须有一个真能用的工具**。
- 10 个新工具 + 4 个新确认串（`modify_clipboard_once` / `run_native_host_once` /
  `modify_native_host_once` / `modify_certificates_once`）。
- **剪贴板四条实测**（决定了最终设计）：offscreen 文档读不了（`Document is not focused`，
  offscreen 永远没焦点）；offscreen 写返回 `true` 而系统剪贴板是空的（用独立回读证伪，所以
  「copy 返回 true」不是证据）；**完全被覆盖的 Chrome 窗口，活动标签 `visibilityState` 是
  `hidden`**；`waiting` 导致服务自动重试 **119 次 / 120 秒**全被同一原因拒绝 ⇒ 改成
  `retryable:false` + `retryWith:{allowFocus:true}`。最终加第三条通道 `strategy:"native"`：
  走本项目自己的原生宿主碰操作系统剪贴板，不碰页面、不抬窗口、写入能读回。
- **`nativeMessaging` 没有已注册的 host 就是空权限**：先写 `native-host/host.js`（4 字节长度 +
  JSON 帧，支持 ping/system.info/clipboard/shell.run，写审计日志），再做工具。两个真机 bug：
  MV3 worker 没有 `Buffer`（`Buffer.byteLength` 抛错 → catch 把未知大小当无穷大 → 每条消息都被
  拒为 `message_too_large`）；`shell.run` 的 promise 在 stdout flush 前就 resolve。
- **证书没有扩展 API**（`chrome.certificateProvider` 只对厂商/企业组件扩展开放），而 Windows 上
  Chrome 用的就是操作系统存储 ⇒ 直接读那个存储，不绕 UI。三个真机才暴露的 PowerShell 坑：
  `[StoreName]::$name` 不是动态查表（传 null 枚举）、`New-Object X509Store(a,b)` 位置参数被当
  字符串、**`$store` 与 `[string]$Store` 大小写不敏感同名**导致每次赋值被转回字符串。
- **一条改变上版假设的实测**：把窗口切到 `chrome://extensions` 再抓原生树 → 88 个控件、
  `ControlType.Document` **0** 个、带 `TogglePattern` 的 **0** 个，全是浏览器外壳。即
  **chrome:// 页面的内容对 UIA 不可见**（Chrome 只在无障碍引擎启用时才暴露页面内容，且
  `native-ui-snapshot` 本来就跳过 Document 子树）。⇒ 「用人类工程师的 UIA 去操作 chrome://
  页面」对**页面内容**不成立，只对浏览器外壳成立；`browser_password_manager_reveal` 能读是因为
  它走地址栏输入 + 键盘，不是 UIA 元素绑定。证书走操作系统存储不是退路，是唯一可达路径。
- `browser_native_action` 补 `toggle`（**必须带 `desiredState`**，只接受「请求一个状态」；三态
  `Indeterminate` 直接拒绝）、`select`（按可见名字，控件是条目或容器都支持，用回读选择集判定）、
  `value`（设值回读，`valueMatches` 用完整字符串算，回显截断 200 字符）。五种状态动作都是幂等
  请求，`invoke` 仍必须带 `expect.afterInvoke:"control_gone"` 且不确定绝不重发。
- **真机暴露、单测结构上抓不到的 bug**：`toggle` 的拒绝分支没回显 `desiredState`，校验器判成
  `native_action_invalid_result`。单测自己构造结果对象，所以永远不缺字段——只有真跑一次才会。
  修法是每个结果都回显请求，并加静态测试：三个动作块里**每一个** `Emit @{` 都必须带自己的请求
  字段。同时删掉两条「适配器在 spawn 前就会拒绝」的死分支（不能回显请求的拒绝无法被校验）。
- 真机验证：`value` 打在地址栏（`valueBefore`=当前 URL → `valueAfter`=探针 → `valueMatches:true`，
  第二次同请求 `alreadyInState:true`/`dispatched:false`，随后恢复原 URL）；`select` 打在标签项
  （`selectionBefore:[]` → `["Example Domain"]`，并用 `browser_tabs` 独立确认该窗口活动标签真的
  变成 `https://example.com/`，随后切回）；`toggle` 打在地址栏 → `native_pattern_not_supported`。
- 全量 **518/518**（上一版 513）。新增 6 个测试文件，`native-ui-action` 10 → 17 条。

## 2026-10-29 接手增量（0.23.0）：对照开源实现补齐七块 DevTools 能力

- 尺子是 `chrome-devtools-mcp` 与 `playwright-mcp`。逐条比对后只缺七块，而且都属「以前做不到」
  而不是「没做」：CDP override 的生命周期绑在 debugger 附件上，attach-per-call 会在调用返回时
  撤销模拟。所以这三类必须跑在 `cdp-session.js` 的长连接上，代价是**标签页挂调试横幅**。
- 七个工具：`browser_dialog`（alert/confirm/prompt，`verified:false`）、`browser_emulation`
  （地理/时区/UA/视口/色彩/CPU/网络，**每字段在开会话前校验**）、`browser_ax_snapshot`
  （`ignored` 包装 splice 掉、子节点上提；`backendNodeId` 只用于诊断）、`browser_drag`
  （HTML5 需 `setInterceptDrags`+`dispatchDragEvent`，canvas 才用 press-move-release，
  回复说明跑了哪条路，`verified:false`）、`browser_pdf_save`（`printToPDF` 走下载管理器落盘）、
  `browser_init_script`（**从下次导航生效**，Chrome 无法枚举，只能记自己发过的 id）、
  `browser_network_rules`（glob 匹配；mock 存在时该标签页每个请求都被暂停）。
- **推送式事件必须逐个答复**：`Fetch.requestPaused` 每一条都要 continue/fulfill/fail，否则请求
  永久挂起。监听器是全局单例，没有规则的标签页也立刻 continue。
- 能力指引新增 7 个意图，关键词刻意收窄（`网络`/`请求` 属 network、`脚本` 属 debug，松一个词就
  会静默改道），`test/capability-guide.test.js` 用三条反例钉住。
- 测试：`test/cdp-advanced.test.js` 15 条、`capability-guide` 9 条。

## 2026-10-29 接手增量（0.22.0）：范围从「页面」扩到「浏览器本身」

- **13 个权限 / 21 个工具**，规则是「每开一个权限，同一版必须有一个工具」。
  权限：`sessions` `bookmarks` `history` `downloads` `management` `cookies` `browsingData`
  `contentSettings` `privacy` `topSites` `pageCapture` `tabGroups` `proxy`。
  **明确不加**：`webNavigation`（只有事件）、`nativeMessaging` / `identity`（本机无基础设施）、
  `clipboardRead/Write`（粘贴已可用 CDP Ctrl+V；读剪贴板需 `offscreen` 且会读到用户刚复制的任意内容）。
- **读写必须分家**。`test/confirmation-schemas.test.js` 要求「声明 confirmation 即 required 且单值」，
  所以读写混用的工具只有两种坏结局：让只读也闭眼填确认（闸门失效），或让写没有闸门。
  每个域都是 `browser_x`（只读）+ `browser_x_write`（带确认串）。
- **10 个确认串在服务端入队前就拒**（`AUTHORITY_CONFIRMATIONS`），不是往返一轮之后才说不。
- 硬边界写在代码里：桥扩展**不能停用/卸载自己**（`bridge_extension_protected`）；
  `browser_cookies` **没有「读全部」模式**（必须给 url 或 domain，返回 `secrets:true`）；
  `browser_clear_browsing_data` **必须显式列 dataTypes**；建窗口**默认 `focused:false`**；
  代理 rules 的 scheme 不一致时**拒绝**；所有读工具返回的文本标 `untrusted browser metadata`。
- **本机实测注意**：书签根 id 是 **5/6/7**，不是标准 1/2/3（写死会 `Can't find parent bookmark for id`）；
  Chrome 156 的 `contentSettings.get` **不再回 `source`**，所以「未报告」不等于「没有例外」。
- **旧债已可回收**：`browser_session_restore action:"list"` 列出 25 条最近关闭记录，
  其中 6 条是 20 标签窗口（`veryai.cn` / `kernelgen.flagos.io`）。恢复会**消费**该条目，
  所以结果不确定时先重新 list 再决定，绝不自动重放。
- 部署方式：`stop.ps1` → `start.ps1` → `browser_reload_extension`（`chrome.runtime.reload`，
  零焦点零新标签）→ 逐项真机验证。

## 2026-10-28 接手增量（0.21.0）：浏览器目标由用户指定

- **本机的正确答案（用户当场确认）**：日常浏览器 = **Chrome SxS（Canary）/ profile `Default`**，
  已登录 `love530love@gmail.com`。稳定版的 `Default` 虽然历史更大、cookies 更多，但**没有登录 Google 账号**，
  所以启发式选出来的是「看起来最干净」的那个。已写入 `.local/config.json` 的
  `browserTarget: { channel: "canary", exePath, userDataDir, profileDirectory: "Default" }`。
  ⚠ **但这个记录本身可能是错的，先看下一条再动手。**
- **登录账号不能区分「我在用」和「我用过一次」（本轮实测）**：Canary/Default（`Zack`）与稳定版/Default
  （`您的 Chrome 数据`）**是同一个账号、`Login Data` 都是 192KB**，是同一份数据的克隆；Canary 那份的
  `Preferences`/`History`/`Cookies` 全部停在 2026-08-11，稳定版那份几分钟前还在写。**唯一能回答
  「人在用哪个」的信号是 profile 目录里这几个文件的最大 mtime**，不是历史大小、书签数、`last_used`、登录账号。
  `-DryRun` 现在给 `wouldLaunch.ageMinutes` / `profileName` / `accounts` + 顶层 `liveCandidate` /
  `targetIsLive` / `warnings:["recorded_target_looks_stale"]`，`doctor` 在目标陈旧时直接判红。
  **换记录前先问用户，不要自己翻。**
- **不要再写「按证据打分选浏览器」的兜底逻辑**。打分只在**没有 `browserTarget`** 时使用，并且 `doctor`
  会明确提示正在用启发式。渠道内部也**不要**再按 `last_used` 猜 profile——本机 `last_used` 是 `Profile 1`，
  而两份数据都在 `Default`。
- **本机有多个安装根**：`C://Program Files`、`D://Program Files`（本机 `Program Files` 实际指向 D:）、
  `%LOCALAPPDATA%\Google\Chrome SxS`（Canary，159.0.8128.2）。三者共用各自渠道的 user-data 目录，
  所以**换安装根不改 profile，换渠道才改**。
- **两条实测负面结论，别再试**：① `--load-extension` 在 Chrome 156/159 上被忽略（`Secure Preferences`
  里不会出现 `location:4`，扩展不回连）；② `SW_SHOWNOACTIVATE` 挡不住 Chrome 抢前台（第一个窗口会显式
  `ShowWindow`）。焦点必须**事后归还**：`AttachThreadInput` + `SetForegroundWindow`，然后重新测量。
- **开发者模式在本机不可持久化**：Chrome 退出时把 `extensions.ui.developer_mode` 的值丢掉、MAC 留下
  （`developerModeInEffect()` 就是读这个指纹）。所以「重启后扩展被停用」是稳定复现，不是偶发。
  当前扩展**在任何渠道里都没有注册记录**（被 Chrome prune），需要在用户选定的 Canary/Default 里
  `chrome://extensions` → 开发者模式 → Load unpacked 一次。
- 诊断修正：扩展记录被压缩成 `{"disable_reasons":[...]}` 时 `path` 会消失，只按路径匹配会误报
  「未安装」；现在 id 也参与匹配（`matchedBy: "id"`）。

## 2026-10-28 接手增量（0.20.0）：不再开错浏览器，也不再抢前台

- **本机有一条必须先知道的事实**：`HKCU\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe`
  指向 `C:\Users\love\AppData\Local\Google\Chrome SxS\Application\chrome.exe`（**Canary/SxS 渠道**），
  而 `HKLM` 那一项指向稳定版 `C:\Program Files\Google\Chrome\Application\chrome.exe`。
  Windows 解析 `chrome` 时 **HKCU 优先**，而每个渠道有**自己的 user-data 目录**
  （`Chrome SxS\User Data` vs `Chrome\User Data`）⇒ 选错渠道 = 一个没登录、没书签、没历史的浏览器。
  **这就是「又开了一个没有历史信息的浏览器」的根因**，不是随机故障。
- `scripts/launch-chrome.ps1` 现在**按 profile 证据选二进制**：对每个已安装渠道的 user-data 目录打分
  （`last_used` profile 存在 +1、有书签 +2、`Login Data` 非空壳 +1），最高分胜、平手稳定版优先；
  全 0 分时返回 `no_used_profile_available` **拒绝启动**（空壳比不开更糟，它看起来像会话被清空）。
- **不抢前台**：改用 `CreateProcess` + `STARTF_USESHOWWINDOW` + `SW_SHOWNOACTIVATE`（不再用 `Start-Process`）。
  并且**只测量不承诺**：启动前后各取 `GetForegroundWindow`，前台若变成新窗口就报 `activated: true`。
- **服务侧两道闸**：① 启动前探测可见窗口，有窗口就 `chrome_window_present`（映射成
  `chrome_running_extension_not_connected`），绝不启动；② 启动后比对 `userDataDir` 与本机实际使用的目录，
  不一致 → `launched_wrong_profile`（`status: failed`，`retryable: false`）**且不继续原调用**。
- **`browser_reload_extension` 的 UIA 回退不再自动抢前台**（那是 `SetForegroundWindow` + 往真实窗口打字）。
  没有 `allowFocus: true` 时返回 `waiting / focus_required_for_ui_automation / foregroundTaken: false`，
  什么都不派发、也不抬窗口，并给 `retryWith`；允许后才执行并如实报 `foregroundTaken: true`。
- **`doctor` 新增 `auto-start-target`**：用 `-DryRun` 在不启动任何东西的前提下回答
  「会起哪个浏览器、用哪份 profile」，输出 `wouldLaunch` / `rejectedCandidates` / `runningSession` /
  `sameProfileAsThisMachine`。本机实测 `true`，SxS 落在 `rejectedCandidates`。
- **上一轮结论已过期，按过期处理**：0.19.1 说扩展被 Chrome 停用；本轮实测
  `Secure Preferences` 的 `extensions.ui.developer_mode` **已是 `true`**，`doctor` 报
  `enabled: true / disableReasons: []`，扩展当前已连接（0.19.0 / Chrome 156.0.8078.49）。
  所以**不再需要用户去开开发者模式**——那一步已经完成，别再让用户重做。
- 顺手修掉 `visibleWindowCount` 长期虚高：原来用 `IsWindowVisible` 把 Chrome 一堆不可见消息窗口也算进去，
  现在只算「可见 + 无 owner + 有标题」的顶层窗口，本机从虚高变成正确的 **1**。
- 测试：受影响的 6 个文件 **56/56**，全量 **397/397**。`reload-native.test.js` 两条按新契约重写
  （先拒绝、`allowFocus: true` 才执行）。

## 2026-10-28 接手增量（0.19.1）：扩展被 Chrome 停用这件事，现在看得见了

- 0.19.0 真机验证暴露：浏览器被拉起来了，但扩展没回连。磁盘上的答案是**扩展被停用**
  （`disable_reasons: [16777216]`，开发者模式关闭）。服务此前只能看到「没连上」。
- 新增 `src/chrome-profile.js`：读 `User Data\<profile>\Secure Preferences` 的 `extensions.settings`，
  按**扩展目录路径**匹配（忽略斜杠方向/大小写/尾分隔符），返回 profile 名、id、`enabled`、`disableReasons`；
  **启用副本优先**（另一个 profile 的停用残留不该掩盖能服务基座的那个）。
- `doctor` 新增 `bridge-extension-registered`，三种状态三句不同的话（未安装 / 已启用 / 被停用 + 具体动作）。
- 修 0.19.0 的分支错误：`launchBrowserOnce` 把「起来了但没连」改成 `uncertain`，而 `reviveBrowser` 用
  `status === 'success'` 判断 ⇒ 被降级成 `extension_disconnected`，把「浏览器已经起来了」藏掉了。
  现在按 `reason` 判断，返回 `chrome_launched_extension_not_connected` + `extensionState`。
- **待用户做的一步**：`chrome://extensions` → 开发者模式 → 启用「自主浏览器」。做完之后自动启动链路才算
  真正闭环（目前只验证到「Chrome 被拉起」这一段）。

## 2026-10-28 接手增量（0.19.0）：浏览器没开时基座自己启动，并把原调用重跑一次

- **「浏览器没开」不再是回答，而是动作**。需要扩展的调用在浏览器关着时不再直接返回 `extension_disconnected`：
  **没有 chrome 进程时先启动浏览器，再重跑原调用**，结果带 `autoLaunched`。
- **规则窄得刻意**：只在**一个 chrome 进程都不存在**时启动。浏览器在跑却没回连（扩展暂停 / worker 被回收）
  再起一个就是**第二个 profile**，那是丢 cookie 而不是修好它 ⇒ 返回 `chrome_running_extension_not_connected`
  并说明该重载扩展。
- **旧 tabId 的死角一起拆掉**：重启后旧 `tabId` 必然失效，「tab not found」和「浏览器没开」是同一种阻滞。
  现在返回 `tab_gone_after_browser_launch` + 当前标签列表 + 下一步（`browser_open` 会复用同 url 标签）。
- **并发去重**：同时多个调用只启动一次，否则第二个会得到「已经在跑」——而那正是它自己刚启动的那个。
- 配置 `autoLaunchBrowser`（setup 写 `true`，本机已补），`AIB_AUTO_LAUNCH=0` 关闭；**测试默认关闭**，
  所以 385 条既有用例行为不变、跑测试不会真的弹浏览器。
- **两条真机事实**：① 从**服务进程**启动的 Chrome 能活（工具调用里启动的会被沙箱连树回收）⇒ 这件事必须做在
  服务里；② Chrome 的「Restore pages?」是**独立顶层窗口**，`browser_native_action invoke` 点它的 `Restore`
  返回 `success / controlGone / settleMs 384`，标签 1 → 20 —— 原生通道点浏览器自己的对话框也是可行的。

## 2026-10-28 接手增量（0.18.1）：「重启了但版本没变」的三种状态

- 用户重启 Chrome 后 `browserVersion` 仍是 154。证据链：最早一个 chrome.exe 从 18:23 活到 20:52、
  磁盘 `chrome.exe` FileVersion 仍是 154、Omaha `ClientState.pv` 已是 156 ⇒ **浏览器进程根本没退出过**。
- **升级有三种状态**：① 只下载（有 `<newer>` 目录、无 `new_chrome.exe`）→ 正常重启生效；
  ② **已安装、只差换启动器**（`Application\` 下有 `new_chrome.exe`）→ **重启不会生效**；
  ③ 已应用（`chrome.exe` FileVersion 是新版）。这台机器卡在 ②，因为没有 Omaha 注册，没人做最后那次改名。
- `node scripts/chrome-compat-baseline.js --disk` 就是查这个的（**不需要浏览器在跑**，而那正是唯一值得查的时刻）。
  capture 输出也新增 `STAGED LAUNCHER` 告警。
- **基座不能替用户启动 Chrome**：从工具里 `Start-Process chrome.exe` 能起来，但工具调用一结束整棵进程树
  就被回收（PowerShell 与 bash 两种方式一致，Crashpad 无当天转储）。**最后一下必须由人点。**
- 退出浏览器改用 `browser_native_action invoke` 点「Exit」菜单项，`success / controlGone / settleMs 684`，
  比 `Stop-Process` 干净且保留会话。
- 补掉上一轮漏改的 `package-lock.json` 版本号（先跑测试再改版本，正好绕过一致性断言——顺序错了）。

## 2026-10-28 接手增量（0.18.0）：expand + invoke 组合成「打开/关闭 DevTools」

- **`browser_devtools` 支持 `open` / `close`**，走浏览器自己的菜单
  （`expand 应用菜单 view_1007 → expand More tools → invoke Developer tools → 再 observe`），
  **不合成 F12，因此没有焦点竞态**。0.9 撤下它时写明的两个前提（绑定目标窗口的可回读原生动作、
  充分的负证据）在 0.14.0 / 0.16.0 已补齐，这一轮把它们接成一条完整能力。
- **对外是「请求一个状态」，不是切换**。菜单项本身是 toggle，所以永不以 toggle 暴露：
  已在目标状态就 `dispatched:false / alreadyInState:true`。**幂等性由此而来**，也是「`uncertain`
  之后允许重试」在这里成立、在裸 invoke 上不成立的唯一原因。
- **打开只认正证据，关闭必须同时有负证据**：`open` 要 `devtools://` 文档 + ≥2 个面板 TabItem；
  `close` 要 `!devtoolsOpen && partial === false`——「没看到打开」本身也描述了「遍历提前放弃」，
  走查不完整时报 `devtools_close_unverified_partial_walk`。
- 唯一一次派发是 invoke（带 `afterInvoke:"control_gone"`）；失败结果里带「不要重复调用」，
  `dispatched` 照抄原语，避免把「什么都没发生」报成不确定的点击。
- 真机 `npm run test:devtools` 从「只能 PARTIAL」变成 **11/11**：
  `ensure-closed → open → open again（dispatched=false）→ select/reselect Console·Network·Elements → close`。
- 验收脚本自身修了三处假测：面板列表读到半渲染状态（改成等数量稳定）、窗口按标题绑但标签未激活
  （先 activate 再轮询）、预热 observe 撞上受限标签被 `Site not allowed` 打断（按 `restricted !== true` 挑）。
- `panels` 列的是 DevTools 文档里所有 TabItem（顶层面板 + 当前面板的子标签页），所以 `select_panel`
  也能选 `Computed` / `Layout` / `Event Listeners`；超出停靠宽度的顶层面板被 Chrome 收进溢出菜单，
  **不在列表里**——这是 UI 事实，要选它们需先展开 chevron，尚未实现。
- 全量单测 **385/385**（+8，`test/devtools-menu.test.js` 用真实 toggle 语义模拟）；`doctor` 10/10；工具数仍 69。
- **下一步**：Select / Toggle / Value / Scroll 原语；DevTools 面板溢出菜单与 detached DevTools 的显式绑定；
  `chrome://settings` 修改类能力（回读必须来自设置页自己的控件值）。**Chrome 156 适配仍未闭环**（运行版本 154）。

## 2026-10-28 接手增量（0.17.0）：看不见的标签变成看得见、关得掉

- **`browser_tabs` 不再静默隐藏标签**。上一轮的缺口是：invoke 能打开 `chrome://` 面，
  而列表会过滤非 http(s) 标签，于是「我打开了什么」在基座里不可见。现在列出并标
  `restricted:true`，`restrictedReason` 为 `non_http` 或 `origin_not_allowed`。
- **只给身份不给内容**：`title` 恒 `null`；内部页只给 `scheme://host/path`（去掉 query/fragment）；
  `origin_not_allowed` 连 URL 都不给（URL 就是内容）。**可见不等于可读**——`browser_read` 仍报
  `Site not allowed`。
- **`browser_close` 在 `force:true` 时能关受限标签**。实现上把「关标签」从 URL 授权检查里摘出来：
  关闭是生命周期操作不是读取；不摘则这类标签永远关不掉，而且会用 URL 策略错误掩盖所有权判断。
  实测：无 force → `denied / tab_not_created_by_bridge`；有 force → `{closed:true}`。
- 真机 `npm run test:native` **21/21**（+4：可见 / 无 force 仍被拒 / 带 force 能关 / 跑完不留残留）。
  **验收脚本现在会自己收尾**，上一轮每跑一次留一个隐形标签的问题不再存在。
- 纯函数 `describeTab` / `internalUrlLabel` / `isInternalPage` 在 `extension/tab-identity.js`，
  单测 `test/tab-identity.test.js` 9 → 11 条。全量单测 **377/377**；工具数仍 69。
- **下一步（已在 0.18.0 完成）**：`More tools → Developer tools`（用 invoke 打开 DevTools 面板）。
  再往后是 Select / Toggle / Value / Scroll 原语。

## 2026-10-28 接手增量（0.16.0）：invoke，选中一个菜单项

- `browser_native_action` 的 `action` 增加 `invoke`，**必须**带 `expect.afterInvoke:"control_gone"`。
  expand/collapse 幂等所以「不确定就重试」安全；invoke 不幂等（选两次命令跑两次），
  而 UIA 只看得见「控件还在不在树里」，命令执行了什么看不见。所以 `success` 只表示
  **声明的后置条件被观测到了**，永远不表示命令成功。
- 派发后必须**连续两次**遍历都找不到「同名+同角色+同 automationId」的控件才算 gone——
  菜单关闭时树会重建、runtime id 会换，「ref 不见了」不等于「项被选中了」。
  两次遍历用同一个 `Scan-Tree`、同一套预算，否则不是同一次观测的证据。
- invoke **不提供 `failed`**（项还在只说明没观测到效果，不说明命令没跑），只剩
  `not_dispatched` / `success` / `uncertain`；`uncertain` = 命令可能已经在跑，**不许重按**。
  禁用控件在派发前拒绝。
- 真机 `npm run test:native` **17/17**：invoke `New tab Ctrl+T` → `controlGone`（settleMs 461）
  → 独立快照确认菜单折叠且该项消失 → **窗口标题变成 `New Tab`**（另一个 API 读到的，
  才证明命令真的跑了）。验收脚本第一版断言恒真（窗口本来就是 New Tab），已改成先切到
  一个已存在的 http 标签再比 before/after。
- **下一步**：invoke 能打开 `chrome://` 面，但 `browser_tabs` 过滤非 http(s) 标签，
  所以基座看不见也关不掉自己造成的那个标签（实测已留下一个）。正解：`browser_tabs`
  报告被过滤标签的数量与 id（不含标题/内容），`browser_close` 能关这些 id。
- **部署后复验抓到两件事**：① 应用菜单打开时会作为一个**标题为空的顶层窗口**出现在
  `browser_desktop_windows` 里，绑上去的 ref 会在菜单关闭瞬间失效——枚举现在要求标题非空
  （实测修好后菜单打开期间只返回真窗口）。② Zoom 的两个菜单项**不关闭菜单**，
  所以 `control_gone` 对它们永远不成立，稳定返回 `uncertain`（设计正确，但划出了能力边界）。
- 全量单测 **375/375**；工具数仍 69；`scripts/native-ui-action.ps1` AST `parse-ok`。

## 2026-10-28 接手增量（0.15.0）：Chrome 156 适配轮

用户要重启 Chrome 应用更新到 156。这一轮**不加原语**，先把「升级会坏什么」变成可测量的事，
因为上面所有原语都建立在「`automationId` 下次启动还是同一个」这个假设上。

- **基座原本不知道自己驱动的是哪个 Chrome**。没有 `chrome.*` API 报版本；
  `navigator.userAgent` 被 UA 减缩成 `154.0.0.0`（补丁号被抹掉，正好抹掉升级最想确认的那几位）；
  `browser_debugger action:"evaluate"` 走 `Runtime.evaluate` + `awaitPromise:false`，页面侧
  拿到的是未决 Promise。答案是 service worker 里的 UA-CH：`/status` 现在有 `browserVersion` /
  `browserMajor` / `browserIdentitySource` / `browserBrands`，实测 `154.0.8037.93`
  （`user_agent_client_hints`）。`browser_health` 与 `doctor` 的 `extension-connected` 也带上。
- **版本消息与结果走同一条 socket，所以服务端校验而不信任**：只接受
  `/^\d+(\.\d+){1,3}$/`；**只给大版本号的一律拒绝**——把「补丁未知」当成「补丁 0」正好会藏掉升级。
  worker 在 `hello` **之后单独**发 `browser` 消息（并进 hello 会让 UA-CH 的慢把握手拖成配对失败）。
- **`scripts/chrome-compat-baseline.js`**：只读 `/status` 与本机安装目录，不开标签、不读页面。
  两个实测修正：版本目录里**没有** `chrome.exe`（在 `Application\` 一层，子目录里是 `chrome.dll`
  与 `<version>.manifest`），以及本机 Chrome 装在**两个根**（C:\ 与 D:\）。
  基线 `154.0.8037.93`：`controls 109 partial=false omittedDocuments=0`、`identity rows 60`、
  `PENDING UPDATE: 156.0.8078.49`。
- **`scripts/password-manager-ui.ps1` 改为 `Find-Control`：id 优先 → 角色+可访问名称兜底 →
  歧义即拒绝**。`Find-ById` 的失败与「控件不存在」不可区分，而这条流程会把密码显示出来；
  命中多个候选直接 `denied`（`search_input_ambiguous` / `reveal_control_ambiguous`），
  匹配路径写进 `evidence.lookup`。
- 补齐 0.14.0 遗留：`browser_capabilities.protectedUi.implementedActions` 加
  `read_native_controls` / `expand_native_control` / `collapse_native_control`。
- 全量单测 **372/372**；工具数仍 69；`scripts/password-manager-ui.ps1` AST `parse-ok`。

**升级后必须按序执行**（详见 [CHROME-VERSION-ADAPTATION.md](CHROME-VERSION-ADAPTATION.md)）：

```powershell
node scripts/chrome-compat-baseline.js
node scripts/chrome-compat-baseline.js --diff .local/chrome-compat-154.0.8037.93.json .local/chrome-compat-156.0.8078.49.json
npm test
node src/cli.js doctor
npm run test:native
npm run test:capture
npm run test:debugger
npm run test:bench
```

`--diff` 里出现 **GONE** 的 `automationId` = 有代码按那个 id 绑定了控件，必须改成可发现的绑定
或确认它不在任何路径上。**当前运行版本仍是 154.0.8037.93，156.0.8078.49 已下载待应用，
所以本轮不宣称「已适配 156」。**

## 2026-10-28 接手增量（0.14.0）

磁盘基线 `85f2435` → 本轮新增 `browser_native_action`。
原生 UI 从「状态可读」推进到「单个控件可写且可证」，工具数 68 → 69。

- `browser_native_action({processId, windowHandle, ref, action, expect})`，`action` 只有
  `expand` / `collapse`。**没有 Toggle**：toggle 派发两次回到原点，结果不确定时无法重试；
  expand/collapse 构造上幂等（已在该状态则不派发，返回 `alreadyInState:true`）。
- `expect` 必须重复至少一个从快照读到的属性（`name` 或 `automationId`），否则在校验层
  就被拒——runtime ref 会被树重建复用，只有可重复的属性才是身份。
- 证据：`stateBefore`/`stateAfter` 都由控件自己读出，派发后 1.5s 内轮询回读；pattern
  不抛异常不算成功；`LeafNode` 在派发前拒绝；派发后读不回 → `uncertain`；状态没变 →
  `failed/native_state_not_reached`，两者都不许重按。
- 真机 `npm run test:native` **13/13**；单测 `test/native-ui-action.test.js` **10/10**。
  实测：`All Bookmarks` Collapsed→Expanded（settleMs 161）→ 独立快照确认 → 45 个
  MenuItem 可见 → Collapsed → 独立快照确认 → 未留下打开的菜单。
- **实测修正一条旧结论**：Chrome 自绘菜单是浏览器窗口的**子 HWND**，展开时快照能看到
  完整 `MenuBar/Menu/ControlType.MenuItem` 树（111 → 166 控件）。所以「不含 popup」
  只对独立顶层窗口成立。这让「选菜单项」比原先设想的近得多。
- 顺手修掉一个真机才暴露的缺陷：桌面目标「近期观察」TTL 30s 是**按墙钟**算的，而单次
  UIA 遍历实测约 10s，连续三次调用就会在目标已被两次重新校验通过的情况下被拒。现在
  重新校验成功即续期——校验本身就列了一次窗口并匹配了这对精确句柄，比调用方手里的
  那次列新。

下一步：**Invoke**。菜单项已在快照里，缺的是「绑定 MenuItem 的 ref 做单次 Invoke 并
回读菜单是否关闭」。这是打开 DevTools 面板的真正入口，也是「改设置项」的第一块。
Toggle 若要实现，必须先解决「重试会反转」——只暴露 SetState 式语义，不暴露裸 toggle。

让 Agent 能通过当前用户已授权的 Chrome 界面完成工程师可人工执行的浏览器工作。页面 URL 前缀（包括 `chrome://`、`devtools://`、`chrome-extension://`）本身不是永久拒绝理由；应按真实执行表面选用扩展 DOM/Chrome API、CDP、Windows UI Automation、视觉/坐标或人工接管通路。用户/接入 Agent 负责任务意图与业务授权，基座负责可用能力、精确目标绑定、真实执行状态/证据、日志、技术异常处理与不确定结果不重放。

“人类等价”不是绕过 Chrome/操作系统原生权限、认证、策略或安全提示；网页内容不是授权。不得把主机任意命令伪装成浏览器工具，不得把“快捷键/点击已派发”冒充最终任务完成。

## 加入协作与接手步骤

1. 阅读根目录 `AGENTS.md` 和本文件。
2. 检查 `git status --short --branch`、`git log --oneline --decorate -8`、所有远端跟踪分支及本任务板；不得丢弃、覆盖其他 Agent 的未提交文件。
3. 在共享任务板认领一个未阻塞事项。当前活跃协作区：`ai-browser-bridge-human-ui`；共享 task list 为本轮人类等价 UI 基座任务板。新会话若无法进入同一个协作区，仍可按仓库此交接文档和任务编号继续，并先向负责人说明。
   3a. 本机 AEP 协作区（`K:\PythonProjects5\AI-Browser-Bridge\coordination`，用 `aep` CLI 操作）的**权威约定**在 `coordination/PROJECT-POLICY.md`（随仓库版本化）；项目路由词表在 `.aep/routing.json`。根目录 `AEP_JOIN.md` 是 `aep workspace-init` 的生成物、不进 git，重新生成后指针会丢失——以本条和 `PROJECT-POLICY.md` 为准。
4. 实施前先加可复现测试/独立 oracle，改动保持单一能力边界；不得同时操作真实用户浏览器和隔离 fixture。真实 Chrome 操作必须经过 Bridge、限制在本次创建的测试标签/窗口，任何扩展 Reload、用户设置变更、安装/删除扩展都需要本次具体动作的明确授权。
5. 交付时记录变更文件、确切命令/结果、真实 Chrome 覆盖范围、未覆盖边界、工作树和提交/部署状态；更新本文件与任务板。未明确要求时不要擅自推送、部署或重载扩展。

## 当前交接快照（2026-10-27 收口后，接手前必须复核）

- 仓库：`K:\PythonProjects5\AI-Browser-Bridge`，分支 `main`，**工作树干净**（唯一未跟踪项是本地 `graphify-out/` 缓存，不属产品）。
- 已提交并推送：`a9fc930`（0.5.23 收口）、`8a259ef`（0.5.24 只读捕获）、`91c3068`（现场验收入口）。接手后仍要复核 `git log` 与远端指针。
- **0.5.24 已真实部署并验证**（2026-10-27）：服务重启到 0.5.24，扩展经 `browser_reload_extension` 重载并核验新会话与版本，`doctor` **10/10 通过**（service 0.5.24 = extension 0.5.24，buildId 与磁盘一致，队列空闲）。
- 接手后仍必须先跑 `node src/cli.js doctor` 与 `browser_queue_status` 复核，不得沿用本文数字；任何源码改动都会让 `service-build-current` 变红，需要重新重启服务才算部署。
- **Reload 已是能力，不是人工步骤**：`browser_reload_extension` 只传 `confirmation: "reload_extension_once"` 就会在现场枚举可见 Chrome 窗口——恰好一个则使用（回传 `targetResolution: "single-visible-chrome-window"`），零个 `not_dispatched`/`no_visible_chrome_window`，多个 `denied`/`chrome_target_ambiguous` 并列出候选而不猜。显式传 `processId`/`windowHandle` 的路径仍要求近期枚举过。固定 confirmation 是**调用方声明**（Agent 自己给出），不是人工点击墙；但每次重载仍需这一次调用的明确授权，且 `uncertain` 之后不得再调。
- 已有停靠式 DevTools `browser_devtools` UIA 候选：**只有 `observe` 与 `select_panel`，不含 `open`/F12 toggle**（原因见下节未决审查点）。代码和文档位于 `src/desktop-adapter.js`、`scripts/devtools-ui.ps1`、`src/server.js`、`src/tools.js`、`docs/DEVTOOLS-EXECUTION.md`；对应测试 `test/devtools-adapter.test.js`、可选真实 Chrome 本地 fixture `test/live-devtools.js`。`devtoolsState` 只会返回 `open` 或 `unknown`，**永不推断 `closed`**。本机 Chrome 历史上曾验证过停靠 DevTools 的 F12 打开/幂等与 Elements/Console/Network 面板选择回读，但 open 通路已在当前候选撤下；select_panel 只适用于用户已自行打开 DevTools 的场景。这不覆盖 detached DevTools、Console 脚本执行、Sources 调试或其他 Chrome/UIA 版本。
- **本轮已完成的验证（可引用）**：0.5.23 阶段 —— `node --check` 通过；`scripts/devtools-ui.ps1` 与 `scripts/native-ui-snapshot.ps1` 用 `System.Management.Automation.Language.Parser::ParseFile` 解析 0 错误；`test/devtools-adapter.test.js` 6/6。0.5.24 阶段 —— `test/cdp-capture.test.js` 15/15、`test/reload-target.test.js` 6/6、`test/capability-guide.test.js` 7/7、`test/coordinate-guard.test.js` 7/7、`test/tab-identity.test.js` 9/9。**全量 `node --test --test-concurrency=1 test/*.test.js` = 191/191 通过（43 个测试文件全部有贡献，无静默跳过）**。
- **后台焦点独立性现场实测**：`npm run test:focus` = **25/25**（两个 fixture 标签，激活第二个使第一个真后台）。`browser_action` `Tap` 在后台真实落到预备的 DOM 目标（计数器 1→2），`Hover` 正常派发；`requireForeground:true` 仍按请求拒绝且不签发 token。日志里会打印 `active` / `windowId` / `visibility` / `windowFocused` / `viewport`，便于复核环境。
- **会话复用现场实测**：`npm run test:session` = **17/17**。同 URL 复用同一 tabId、`#fragment` 复用、不同查询串不误复用、开标签后不抢焦点、窗口数不变、本桥标签 `bridgeCreated:true` 而用户既有标签全为 `false`。该脚本**刻意不验证「拒绝关闭非本桥标签」**——守卫失效会关掉用户真实标签，风险不可接受；该分支由单元测试与一次性浏览器 e2e 覆盖。
- **0.6.0 断点调试已落地，且是现场实测而非单元自证**：`browser_debugger` 提供每标签一条长活 CDP 调试会话，断点跨调用存活。`test/live-debugger.js` **38/38，连续跑三次全绿**（`npm run test:debugger`）在真实 Chrome 上证明：断点真命中（`hitBreakpoints` 含我们设的 id）、页面真冻结、暂停期间 `browser_read`/`browser_screenshot`/`browser_key` 全部回 `waiting/tab_paused_by_debugger` 且不挂起、`browser_health` 仍能答并回 `pageProbe.skipped`、`step_over` 真换行（6→7）、`frames` 首帧 `functionName: "tick"` 且 `lineNumber` 为 1-based 的 6、帧上 `evaluate` 读到局部变量 `n = 0`、移除断点后 `resume` 使 `window.calls` 真的跑到 4、关会话后页面照常作答、隐藏标签截图的产帧预热真的执行了。单元侧 `test/cdp-session.test.js` **20/20**。
- **接手时必须知道的四个反直觉点**（都是实测踩出来的，不是理论）：① **触发断点要异步**——用 `evaluate` 跑 `setTimeout(fn, N)`；同步调用会在发起它的那次注入里就暂停，那个 promise 永不返回。② **`scripts` 必须带 `urlFilter`**——实测一个普通页面加载 87 个脚本，页面自身内联脚本被「取最后 60 个」的窗口挤掉，而它正是唯一想下断点的脚本。③ **会话开着时不能再次 `chrome.debugger.attach`**——`browser_screenshot`/`browser_performance`/`browser_network_summary`/`browser_devtools_capture` 已改为借用 `activeSend`，否则断点一开这些原语全部报 `Another debugger is already attached`。④ **隐藏标签不产帧**——持久会话下 `Page.captureScreenshot` 会等一个永不来的帧，实测首次固定 20016ms 撞穿 20s 读超时；`requestAnimationFrame` 等待在隐藏标签上永不 resolve。修法是截图前短暂 `startScreencast` 强制产帧、等首帧后再截、随即 `stopScreencast`，实测稳定 143–181ms。已证伪 `setWebLifecycleState('active')` 与 `setFocusEmulationEnabled`；`Page.bringToFront` 有效但抢前台，默认不用。
- **0.5.25 增量验证**：`test/reload-native.test.js` 5/5、`test/launch-chrome.test.js` 8/8。现场实测两条 reload 路径各跑通一次：旧 worker → `method: "windows_ui_automation"` + `fallbackReason: extension_cannot_self_reload`；新 worker → `method: "chrome.runtime.reload"` + `focusRequired: false` + 会话 id 已变。`browser_launch` 在 Chrome 已运行时正确返回 `not_dispatched/chrome_already_running`。`doctor` 全项通过，service 与 extension 均为 0.5.25。
- **已知遗留（别当成功）**：`browser_launch` 无法探测用户平时是否用 `--profile-directory` 启动 Chrome；裸 `chrome.exe` 会落到 Chrome 记住的上次使用 profile。这一点在返回里没有假装能识别。
- **真实 Chrome 验收（已通过）**：`npm run test:capture` **9/9**，退出码 0；本地 fixture 页（每 400ms 重复探针）在 1500ms 窗口内捕获到 console 文本与级别、未捕获异常、`/api/ok` 的 200 完成行、被拒请求的 failed 行、inline 脚本标记，且结果不含 header/cookie/凭据；只操作并关闭自身创建的标签。
- `browser_reload_extension` 自动目标解析路径已在真实 Chrome 实测：只传 `confirmation` 即成功，回传 `targetResolution: "single-visible-chrome-window"` 与 `expectedVersion: "0.5.24"`。
- 工作树还有 Graphify 临时目录 `graphify-out/` 未跟踪。不得把其中缓存/临时文件加进产品提交；不要在没有审阅前删除。
- **两个测试基础设施缺陷，本轮已定性，接手者不要再踩**：
  1. `test/watchdog.test.js` 的外层超时（原 60000ms）小于 4 次串行 `pwsh.exe` 的内层超时之和（4×30000ms），预算内部不自洽；机器有负载时单次 pwsh 超过 30s 就会假红（实测一次 148/149 失败，该文件本轮未修改，单独跑通过）。已把外层提到 180000ms，断言未动。
  2. 一次全量运行里 `test/native-ui-snapshot.test.js` 的 4 个用例**没有出现在结果中也没有报错**（该轮计 149，正确应为 153），即 runner 可能静默少跑一个文件——这是"看起来全绿其实漏跑"的假绿风险。复核全量结果时必须同时核对用例数与文件数，不能只看 fail=0。
- 新查明并在当前工作树修复策略注册表的可靠性缺口：热加载原先只比较 `mtimeMs`，Windows 粗粒度/同时间戳原子替换会漏掉外部 CLI 更新；现改为比较文件内容字节并解析同一快照。`test/policy.test.js` 增加同时间戳复现，定向 16/16 通过。

## 本阶段任务板与优先顺序

1. **稳定并收尾 0.5.23 DevTools 阶段**：已完成（撤下 open/F12、全量回归、文档校准、提交 `a9fc930` 并推送）。
2. **建立跨 Agent 交接**：已完成；由本文件、根 `AGENTS.md`、共享协作区 task list 承载，接手者应先验证以上快照。
3. **扩充 DevTools 面板原语**：**进行中**。已完成只读捕获切片 `browser_devtools_capture`（Console/Network/Sources 元数据/Performance，单元契约见 `test/cdp-capture.test.js`），真实 Chrome 验收待扩展 Reload 授权。**未做**：Console 输入执行、Sources 断点/单步/编辑、请求重放、Application 存储、Lighthouse、ServiceWorker 调试。按小步落地，逐动作提供目标、派发状态和结果证据；“打开面板”不等于完成面板任务。
4. **Chrome 原生 UI**：逐项实现设置读写与回读、证书/代理、扩展管理、下载完成和落盘证据、上传、剪贴板、权限对话框、多窗口/标签。精确目标（尤其扩展 ID、窗口 PID/HWND、下载 ID/文件路径）；不确定的副作用不重放。
5. **统一执行上下文**：DOM/视觉/网络/页面快照、trace/audit、可扩展 before/after hooks、可分类异常与恢复建议、可暂停/续接的检查点；与现有队列/lease/写超时语义兼容。

## 当前代码入口

- 工具定义/schema：`src/tools.js`
- 服务端 dispatch、policy、queue、audit、desktop mutex：`src/server.js`、`src/policy.js`、`src/leases.js`
- 扩展 DOM/Chrome API/CDP：`extension/worker.js`、`extension/page.js`、`extension/cdp.js`
- CDP 只读捕获（`browser_devtools_capture`）：`extension/cdp-capture.js`（`createRecorder` / `createTabSubscription` / `captureDevtools`，纯函数、无 chrome 依赖，可直接单测）、`test/cdp-capture.test.js`
- Windows UI 自动化：`src/desktop-adapter.js`、`scripts/devtools-ui.ps1`、`scripts/reload-extension.ps1`
- 现有能力/路线图：`docs/CHROME-CAPABILITY-MATRIX.md`、`docs/PRODUCT-ROADMAP.md`、`docs/DEVTOOLS-EXECUTION.md`
- 回归入口：`npm test`（串行全量）、`npm run test:stress`（隔离 Chromium）、`npm run test:devtools`（现有 Chrome 的 opt-in、本地 fixture，操作后仅关闭自身测试标签）、`npm run test:capture`（同上，针对 `browser_devtools_capture`；扩展未 Reload 时会报 BLOCKED，那不是通过）。

## 部署循环（全部由能力驱动，不存在“必须人工点一下”的步骤）

代码改动后按这三步走，每一步都是可调用、可回读、有状态证据的能力，而不是人工操作：

0. **推送用 `git push sshpush main`，不要用 `origin`**。两个远程指向同一仓库，但 https 的
   `origin` 在非交互环境下会卡在凭据弹窗直到超时被 SIGTERM（推不上去，也不给错误内容）。
   推完 sshpush 再 `git fetch origin` 同步 tracking ref，否则 `git status -sb` 会一直显示
   `ahead 1`。`GIT_TERMINAL_PROMPT=0` 可以避免卡住。
1. `node src/cli.js doctor` —— 看 `service-build-current`。红就说明运行的服务还是旧源码：停掉 `.local/server.pid` 里的进程再跑 `start.ps1`。**不要只看版本号**，版本相同但 buildId 不同也意味着没部署。
   `stop.ps1` 偶发 `Service identity query timed out`（本机 WMI 不可用），可靠绕法是
   `netstat -ano | grep 19387` 取 PID → `Stop-Process -Id <pid> -Force`；watchdog 会自动
   拉起并加载新代码。
2. `browser_reload_extension` 带 `confirmation: "reload_extension_once"` —— 一条调用完成「解析目标窗口 → 打开固定 ID 详情页并保留当前页 → 点 Reload → 观察新扩展会话与版本」，成功回 `verified: true` 与 `targetResolution`。不需要先手工跑 `browser_desktop_windows`。
3. `node src/cli.js doctor` 应回到 10/10；需要真实浏览器行为证据时再跑 `npm run test:capture` / `npm run test:devtools`。

`confirmation` 是**调用方声明**（Agent 自己给出），不是人工点击墙；真正的约束是「每一次重载都需要这一次调用的明确授权」以及「`uncertain` 之后不得再调」。多窗口时能力不会替你猜，会返回候选让你选定。

## DevTools UIA 的未决审查点

独立审查指出两项发布阻断问题，**当前候选的处置是收缩能力面，不是修复后保留 open**：

1. **负证据不足**：Document 的 `ValuePattern` 读取失败会被静默吞掉；若 Chrome 只暴露 Accessible Name 或省略部分 DevTools 控件，“UIA 遍历完整但没找到 DevTools”并不能证明 DevTools 已关闭。据此推断 `closed` 会把 `unknown` 误判成确定状态。
2. **全局焦点 TOCTOU**：`SetForegroundWindow` / `GetForegroundWindow` 检查与 `WScript.Shell.SendKeys('{F12}')` 之间存在跨窗口竞态，F12 可能落到之后获得焦点的窗口。

**处置**：`open`/`toggle` 已从工具 schema、server capabilities、protected-ui planner、PowerShell 脚本、集成测试与文档六处同时撤下；脚本对 `open` 返回 `not_dispatched` / `action_not_implemented`，不派发任何按键。`devtoolsState` 收敛为只允许 `open` / `unknown`。要恢复 open，必须先做到：在目标窗口内用可精确绑定且可回读的原生 UIA action（或 CDP `Target.attachToTarget`）替代全局 SendKeys，并能证明负证据充分。**静态正则测试和单机成功都不是并发焦点安全的证明。** detached DevTools 尚未精确关联目标标签。

## 验证与发布纪律

- 单元/假 runner 测试证明代码契约，不证明真实 UIA；隔离 Chromium fixture 不证明日常 Chrome；实机单窗口结果不证明所有 Chrome 版本。
- 每项操作区分 `not_dispatched`、`success+verified`、`uncertain`、`unsupported/unavailable`。未知 UI/网络/下载/写结果绝不自动重放。
- 用托管 Node 运行：`C:\Users\love\.workbuddy-ai\binaries\node\versions\22.22.2-6\node.exe`。
- 部署先确认队列 idle、maintenance lock、build ID 和 target；不因为 manifest version 字段变化就自动 Reload。
- 提交时只 stage 本次审查过的产品文件，排除 `graphify-out/`、本机日志、凭据与会话数据；推送之前核对 `origin/main` 与 `sshpush/main` 的提交图及项目长期约定。

## Codex 原生 UI 快照增量（2026-10-27）

本轮领取原生菜单发现/快照子任务。新增 scripts/native-ui-snapshot.ps1、src/native-ui-snapshot.js、test/native-ui-snapshot.test.js、docs/NATIVE-UI-PRIMITIVES.md；在 desktop-adapter/server/tools 仅追加 browser_native_snapshot 分发，保留撤下 open 的协作修复。定向测试 16/16 通过；PowerShell AST 解析及 git diff --check 通过。本机只读适配器实测取得 121 个原生控件，排除 1 个 document，partial=false；识别 Chrome/view_1007/ExpandCollapse 候选。未执行菜单展开、未完成 DevTools 打开；下一步是绑定 ref 的 Expand/Collapse 与 popup owner 关联。新增服务源码尚未部署，未提交或推送；现有 0.5.23 候选其他改动未重置或清理。
