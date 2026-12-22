# 现场报告：CNIPA 商标网批量近似检索（20 查询 · 86 屏）——截图定屏、savePath 白名单与整页截图缺口（2026-12-22）

- 宿主：Windows，Chrome，AI-Browser-Bridge 扩展
- 客户端：Qoder Desktop（`agent: "qoder"`；MCP 工具前缀 `mcp__ai-browser-bridge__*`）
- 站点：`https://wcjs.sbj.cnipa.gov.cn/list`（中国商标网·商标查询，Vue 2 列表页，SSO 已登录）
- 场景：第二批四类（第 9/16/24/42 类）「彝笙」提交前近似检索——5 个词 × 4 个类 = **20 个查询**（每查询 1–4 页、每页 50 条），全部 **86 张截图**人工核对后归档（21,904,293 B，3840×1907）
- 版本基线：**0.58.0**（savePath/overwrite、resultPath、tabUrlNow、SERVICE_DOWN 退避重试均已生效）
- 结果：**20/20 查询、86/86 截图完成**；全程 14:20–15:20 无 service-down、无重启、无重连

---

## 一、结论先行

| 项 | 表现 |
|---|---|
| 服务稳定性（0.58.0） | ✅ 全程零 service-down、零重试 |
| `browser_eval` / `browser_eval_verified`（sessionStorage+reload 查询、`goPage(N)` 翻页、滚动） | ✅ 可用；verified reload 回 uncertain+`tabUrlNow`（可预期，见 §五） |
| `browser_screenshot` `savePath` | ⚠️ 只能写 `uploadRoots` 内 → 86 张全先落业务目录 `60_店铺经营\平台开票_20261118\…` 再 mv，污染业务目录、收工要清残留 |
| 截图定屏 | ⚠️ 首拍常拍到缩略图 loading spinner（`img.complete && naturalWidth>0` 全过也照样拍到）→ 靠「抖动滚动 + 等 5s + `overwrite:true` 重拍」绕过 |
| 长页截图 | ⚠️ `browser_screenshot` 只有 `{tabId, savePath, overwrite, agent}`，无 `fullPage`/`clip`/等待参数；H≈4272px vs 视口 1271px → 每页 4–5 屏 + 补缝屏，86 屏全靠手工 scroll→等→shot |
| commandId / 就绪轮询 | ⚠️（低）verified reload 必回 uncertain；长循环要手工造 200+ 个唯一 commandId；就绪判断只能自己写 eval async 轮询 |
| tab lease（1 小时、单 agent） | ✅ claim 后同 agent 写调用自动续期，0 次冲突 |

---

## 二、P2-1：`browser_screenshot.savePath` 与上传白名单绑死

**现象**：0.58.0 的 `savePath` 校验「绝对路径、父目录存在、在 `uploadRoots` allowlist 内」（`src/tools.js:621` 描述原文：*Pass savePath (an absolute path under a configured upload root) to write the PNG to disk*）。截图是**读产物**，却要占用**上传白名单**目录：

- 本次 86 张（21.9 MB）全部先写进 `J:\WorkAndData\双柏彝笙商城\60_店铺经营\平台开票_20261118\20261222_*.png`（现成的 uploadRoot），事后再逐个 `mv` 到 `30_商标案件\50_2026-12_第二批四类_9_16_24_42\01_检索\`。
- 业务目录被临时文件占用（上次 12-17 还发生过同名覆盖/误删 tracked 件的风险场景），收工必须逐项核对零点残留。

**建议**（任选一）：
1. 新增独立 `screenshotRoots`（或 `outputRoots`），`browser_screenshot` / `browser_capture_element` / `browser_eval.resultPath` 共用；不配时回退 `uploadRoots`（向后兼容）。
2. 或 `savePath` 不再校验 allowlist，只保留「绝对路径 + 父目录存在 + 非符号链接 + `overwrite` 保护」。
3. `config.json` 已是热读取，加字段即可，无需改扩展。

---

## 三、P2-2：截图定屏——首拍 spinner

**现象**：reload / `goPage` / 滚动后 `browser_screenshot` 首拍经常截到缩略图的环形 loading spinner，而先行的 eval 检查 `imgs.filter(i=>i.complete&&i.naturalWidth>0).length === imgs.length` 已全过（浏览器认为图已加载，画面仍是 spinner 帧）。

**实例**：`20261222_彝生_第9类_179件_p4_3.png` 首拍 rows 176–179 是 spinner（29/29 全 complete）；PIL 裁剪放大确认后按下面步骤 `overwrite:true` 重拍，得干净图（296,140 B）。同样修正出现在 彝生×42 p3/p4、彝生×9 p1–p4、彝笙×9 p4 等多处。

**本次 workaround**（已写入检索记录）：
```
window.scrollTo(0, Y-20); await sleep(600); window.scrollTo(0, Y); await sleep(5000);  →  browser_screenshot(savePath, overwrite:true)
```

**建议**：
1. `browser_screenshot` 加可选 `settle`：`{waitForImages:true, quietMs:300, frames:2}`（注入端在截图前等所有 `img.complete` 且连续两帧画面无变化）。
2. 或在回执 JSON 里带 `imagesPending` / `fontsPending` / `settled`，让 agent 程序化判断，而不是靠 PIL 看图。
3. 文档在 `browser_screenshot` 描述里提示「懒加载/路由切换后首拍可能截到 loading 帧」。

---

## 四、P2-3：长页无整页（fullPage）或分区（clip）截图

**现象**：wcjs 列表页 H≈4272–4272px、`innerHeight` 1271px、视口 1270×1271（PNG 3840×1907，dpr 1.5）。一次查询 1 页 = 4 屏（scrollY 0 / 1100 / 2200 / 3300–底）；相邻两屏常漏 1–2 行，要补中间屏（`_4m`/`_1m`/`_2a`/`_2b`）。20 个查询共 86 屏，全是「scroll → 等 5s → screenshot → 看图确认缝隙」循环。

**证据**：`browser_screenshot` schema 只有 `{tabId, savePath, overwrite, agent}`（`src/tools.js:621`），无 `fullPage` / `clip` / `scale`。`browser_capture_element` 只能按元素 ref 裁。

**建议**：
1. `browser_screenshot` 增加 `fullPage:true`（`Page.captureScreenshot {captureBeyondViewport:true}` / `Page.getLayoutMetrics`）或 `clip:{x,y,width,height}`。
2. 或新增只读 `browser_scroll_capture`：按窗口高度分段滚动+截图，自动 10% 重叠，并对每段套用 §三 的定屏。
3. 若短期不做，至少在 README 写明「无整页截图，需分段」。

---

## 五、P3：verified reload、commandId 与就绪轮询

1. **verified reload 必回 uncertain**：`browser_eval_verified` 表达式 `sessionStorage.setItem('params', JSON.stringify({...})); location.reload(); 'reloading'`，`expect:{anyChange:true}`，`timeoutMs:15000` → 回 `{status:"uncertain", dispatched:true, reason:"verification_interrupted_after_dispatch", tabUrlNow:…}`。0.58.0 的 `tabUrlNow` 已让「现在在哪」可见，可用；建议在 expect `anyChange`/`navigation` 命中并把 `tabUrlNow` 带回来时，直接判 `outcome:"navigated"` 记成功（而不是 uncertain），减少每查询 1 次「必然 uncertain」的账本噪音。
2. **commandId**：`command_id_params_mismatch` 语义清晰；长循环（本次 20 查询 × 每查询 reload + 5 屏截图 + 多次滚动 = 200+ 唯一 id）全靠调用方手工造。建议 `commandId` 省略时由 bridge 生成并在回执 `commandId` 返回（或加只读 `browser_command_status {commandId}` 查已录 outcome）。
3. **就绪轮询**：判断 Vue 列表 reload 完成（`params.intCls/name` 匹配、`loading===false`、`pageNum` 正确、`dataList.length>0`）全靠自写 eval async IIFE（≤24×500ms sleep）。若 `browser_eval` 支持 `waitFor`（条件表达式 + timeoutMs，服务端只发一次、由页面侧 MutationObserver/定时器求值）或 `browser_wait_for {expression, timeoutMs}`，可省掉模板化轮询。

---

## 六、未构成问题 / 已验证可用

- `browser_eval`（read）不消耗写账本，随查随用；单次表达式的 async IIFE 轮询（最长 12–15s）正常返回。
- `browser_screenshot` `savePath` + `overwrite:true` 同文件重拍正常，回执 `saved {path, bytes, sha256}` 准确。
- 0.58.0 `SERVICE_DOWN` 短退避重试：本轮 0 次触发（服务未重启）。
- tab lease：1 小时单 agent 连续写无冲突，claim 一次即可。
- `browser_eval` 的 `resultPath` 本轮未用到（返回体均 < 8k 字符）。

---

## 七、复现材料（本机）

- 检索记录（265 行 / 19,531 B）：`J:\WorkAndData\双柏彝笙商城\30_商标案件\50_2026-12_第二批四类_9_16_24_42\01_检索\00_检索记录_20261222.md`
- 86 张归档 PNG 同目录（合计 21,904,293 B）。
- 查询参数：`sessionStorage.params = {qw:1, qm:1, qt:[], intCls:'<类>', similarGroup:'', name:'<词>', imf:'', img:null}`（qw=1 自动查询/近似，qm=1 汉字）；**reload 带 pageNum 无效**，翻页走列表组件 `goPage(N)`（`this.params.pageNum=e; this.ck=this.ck; this.search(this.params)`）。
- 读列表组件：从 `.container.__vue__` 递归找 `$data` 含 `total` 与 `dataList` 的子组件；item 字段 `regNum / intCls / appDate / appNameCn`。
- 截图命名：`20261222_<词>_第<类>类_<总件数>件[_p<页>]_<屏>.png`；spinner 修正历史见 检索记录 §五.5。

---

## 八、处置回执（0.59.0，2026-12-22）

| 报告项 | 处置 | 代码位置 / 用法 |
|---|---|---|
| P2-1 `savePath` 绑死 `uploadRoots` | 新增 `outputRoots`（`config.json` 可选项，热读取）：配置后 `browser_screenshot.savePath`、`browser_capture_element.savePath`、`browser_eval.resultPath` 只认输出根；未配置/为空时回退 `uploadRoots`（向后兼容）。`node src/cli.js allow-output-root <dir>` 追加去重并写入绝对路径；`/status` 与 `doctor` 增加 `outputRoots` 计数。拒绝回执点名 `outputRoots` 与 `allow-output-root`。 | `src/config.js`、`src/server.js`（`saveTarget`/`liveUploadPolicy`/status）、`src/cli.js`、`src/tools.js` |
| P2-2 首拍 spinner | `browser_screenshot` 新增可选 `settle`：`true` 或 `{waitForImages=true, quietMs=300, frames=2, timeoutMs=8000}`。先经页面只读探针 `browser_settle_probe` 等图片/字体/`readyState`，再连续截图直至 `frames` 帧字节一致才返回；隐藏标签页保持 screencast 并逐帧 ack 供对比；超时仍返回最后一帧并标 `settled:false, timedOut:true` 与 `recommendedNextAction`。不传 `settle` 行为不变，仍返回 `pageState`。 | `extension/page.js`、`extension/worker.js`、`src/tools.js` |
| P2-3 无整页/分区截图 | `browser_screenshot` 新增 `fullPage:true`（`Page.getLayoutMetrics` 取整页尺寸，`captureBeyondViewport:true`，回执带 `pageSize`）与 `clip:{x,y,width,height,scale}`（文档 CSS 像素整区，scale 0.1–4），二者互斥并在入队前校验。 | `extension/worker.js`、`src/tools.js` |
| P3-1 verified reload 必回 uncertain | `browser_eval_verified` 派发期间监听本 tab 的 `chrome.webNavigation.onCommitted/onCompleted`（frame 0）与 `chrome.tabs.onUpdated`；文档被替换时按 `outcome:"navigated"` 返回 `navigation.mechanism:"document_navigation"`（同 URL 为 `document_replaced_by_reload`），`anyChange` 或新 URL 已满足的 `urlContains` 直接成功；原 URL 变化与 expect 判定逻辑保留。 | `extension/navigation-settle.js`（`createDocumentNavigationTracker`）、`extension/worker.js` |
| P3-2 commandId 手工造号 | 写调用省略 `commandId` 时服务端自动生成并在回执附加 `commandId` 与 `commandIdGenerated:true`（只读工具不生成、不记账）；新增只读本地工具 `browser_command_status{commandId}` 查当前进程账本（`found/record{hostId,tool,outcome,dispatched,recordedAt,ageMs,paramsHash}` 或 `status:"not_found"`）。 | `src/server.js`、`src/tools.js`、`src/tool-index.js`、`src/agent-advice.js`、`src/priority-engine.js` |
| P3-3 就绪轮询 | 新增只读 `browser_wait_for{tabId, expression, timeoutMs 100–30000, pollMs 50–2000}`：由扩展 worker 轮询只读求值直到真值（`status:"matched"` + `value/elapsedMs/polls`）或超时（`status:"timeout"` + `lastValue/lastError`），断连返回 `waiting` 可续查。 | `extension/worker.js`、`src/tools.js`、`src/tool-index.js`、`src/priority-engine.js` |
| 附带修复 | `loadConfig` 接受 `browserTarget:null`：CLI 回写配置（`allow-upload-root`/`allow-output-root`）后二次加载不再报 `Invalid local configuration.`。 | `src/config.js` |

验收：新增 `test/field-report-1222.test.js` 12 项覆盖以上各项（详见 CHANGELOG 0.59.0）。
