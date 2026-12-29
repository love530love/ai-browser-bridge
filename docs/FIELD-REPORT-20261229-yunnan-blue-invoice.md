# 现场报告：云南电子税务局蓝字数电普票开具 3 张（19,289.90 元）——upload 回执假阴性、明细导入与 XML 核验（2026-12-29）

- 宿主：Windows，Chrome，AI-Browser-Bridge 扩展
- 客户端：Qoder Desktop（MCP 工具前缀 `mcp__ai-browser-bridge__*`）
- 站点：`https://dppt.yunnan.chinatax.gov.cn:8443/blue-invoice-makeout/invoice-makeout`（全国统一规范电子税务局·云南，蓝字发票开具，Vue 2）
- 场景：为常年线下零散采购的购方分三类（工程零件 11 行 / 劳保用品 7 行 / 粮油米面 6 行）开具 3 张数电普票，价税合计 **19,289.90** 元（不含税 19,098.90 + 税额 191.00，1% 征收率）；下载 PDF/OFD/XML 三件套、XML 逐项核验并归档
- 版本基线：**0.59.0**（修复结果进入 **0.60.0**）
- 结果：**3/3 张开具成功并归档**；发现 1 个 P1 回执假阴性（已修）、2 个 P2 技能缺口（已补）、若干 P3 工具/site 适配（已文档化）

---

## 一、结论先行

| 项 | 表现 |
|---|---|
| 蓝字发票开具全链路（选开具信息 → 购方填写 → 明细导入 xlsx → 主表核对 → 预览 → 开具 → 成功页） | ✅ 3/3 完成；未触发扫脸或风险预警 |
| `browser_upload_verified` 明细导入回执 | 🔴 **P1 假阴性**：页面已显示"文件导入成功…"但回执 `selected:false / fileName:'' / size:0` → **0.60.0 已修**（§二） |
| 明细模板、成功文案、Vue2 抽屉、xlsx 导入 | ⚠️ 站点配方未固化 → 已写入 `skills/platform-invoice-upload/SKILL.md §1.1`（§三） |
| 技能可发现性 | ⚠️ `platform-invoice-upload` 只在仓库 `skills/`，未随 Qoder 插件打包 → 0.60.0 起多技能同步（§三） |
| IDM 二次确认下载 | ✅ PowerShell UIAutomation 配方（1006「开始下载(S)」/1079「下载完成」）实测可用 → `§1.2` |
| OFD / XML 下载 | ✅ Chrome 直接落盘 `E:\Downloads\`，无 IDM 弹窗；XML zip 独立临时目录解压核验 |
| XML 核验 | ✅ 票号/买卖方/19 位税收分类编码/单价/金额/税额/价税合计/大写/签名时间逐项一致 |
| 工具 schema 限制与延迟生效 | ⚠️ 已文档化到 `skills/ai-browser-bridge/SKILL.md`（§四） |

---

## 二、P1（已修）：`browser_upload_verified` 在清空 input 的上传组件上报假阴性

**现象**：明细导入右侧抽屉内 `.t-drawer--open input[type=file]` 上传底稿 xlsx 后，页面右侧立即回显 `文件导入成功，处理项目信息记录 N 条，处理成功 N 条，0 条处理失败。`，但同一次 `browser_upload_verified` 回执为：

```json
{ "selected": { "selected": false, "fileName": "", "size": 0 } }
```

**根因**：`extension/page.js` 的 `applyUpload` 在 `dispatchEvent(input)` / `dispatchEvent(change)` **之后**才读取 `el.files`。antd rc-upload、Element UI 等上传组件会在自己的 change 处理器里把原生 input 清空（`value=''` / `files=null`，目的是允许重选同一文件再触发 change）。文件实际已交付页面，回执却是"未选中"。

**影响**：agent 若信回执会判定上传失败并重试 → 重复导入明细行、金额错乱；或中断流程等待人工。0.59.0 之前所有走这类组件（antd/Element）的上传都有同一风险。

**修复（0.60.0）**：
- `extension/page.js` `applyUpload`：在派发事件前快照赋值结果 `assignedFile`（校验 `name` 与 `size`），回执 `selected` / `fileName` / `size` 取自快照；派发后若原生 input 被清空，补充 `inputClearedAfterDispatch: true` 与 `postDispatchFiles: 0`，`note` 改为"以页面导入行或消息判断验收，而不是 input 是否仍持有文件"。
- `src/tools.js`：`browser_upload_verified` 描述同步说明新语义。
- `test/upload-verified-targets.test.js`：新增 1 个测试（change 处理器清空 `files` 时仍 `selected:true`、`inputClearedAfterDispatch:true`、`postDispatchFiles:0`），该文件 7/7 通过。
- `skills/ai-browser-bridge/SKILL.md`：新增 "Upload receipt semantics (0.60.0)" 段，明确旧宿主回执为假阴性时先只读核对页面成功文案、绝不重放上传。

**现场处理**：当时以系统主表回填与成功文案为准，未重放上传；3 张各导入 1 次成功。

---

## 三、P2：站点配方与技能可发现性缺口（已补）

### 3.1 蓝字发票开具配方 → `skills/platform-invoice-upload/SKILL.md §1.1`

本次实测的站点细节此前无记录，已补写：

- "选择开具信息"顶部抽屉 `.t-drawer--top` 是 Vue2：`el.__vue__` 向上 `$parent` 到含 `formData` 的组件（实测 hops=2）写字段后调 `handleConfim()`（页面原拼写）；Vue3 风格 `__vueParentComponent` 取不到。
- 初始页 input 索引及 `browser_at` ref 映射（名称/税号/地址/电话/开户行/账号与两个"是否展示"checkbox），勾选展示后四项进入票面备注区（XML 无独立 Remark 节点，来自 `BuyerInformation`）。
- 税局 xlsx 模板：sheet `1-明细模板`，第 4 行起 项目名称（不带 `*简称*`）| 19 位税收分类编码 | 规格型号 | 单位 | 数量 | 含税单价 | 含税金额 | 税率 0.01；抽屉 `.t-drawer--right.t-drawer--open`；含税单选默认 value=2；成功文案固定。
- 主表 `document.querySelectorAll('table')[1]` 每行 `tbody tr td input` 值序 `["", 项目名称, 规格型号, 单位, 数量, 含税单价, 金额含税, "1%", 税额]`，逐行读回核对。
- 抽屉动画卡住时冻结过渡与 transform；偶发"提示 非法请求 关闭"弹窗：关闭后只读核对，不重放。
- 成功页字段（开票成功/开票时间/价税合计/数电发票号码/当前可开具发票额度）；额度按不含税金额扣减。
- 下载三件套差异：PDF 走 IDM；OFD 与 XML zip 由 Chrome 直接落盘。
- 数电普票 XML 节点映射（`Header/EIid`、`InherentLabel`、`BasicInformation`、`IssuItemInformation` 中 `UnPrice`=不含税单价、`Amount`=不含税金额、`ComTaxAm`=税额、`TotaltaxIncludedAmount`=含税金额、`TaxBureauSignature` 等）。

### 3.2 IDM 下载确认配方 → `§1.2`

PowerShell UIAutomation 完整脚本：`Get-Process IDMan` 取含 `MainWindowTitle` 的窗口 → `ShowWindow(5)` + `SetForegroundWindow` → `AutomationId 1006` 按钮 `BoundingRectangle` 中心 → `SetCursorPos` + `mouse_event` 真实点击（InvokePattern 常无效）；「下载完成」弹窗找 `AutomationId 1079` 子控件 `NativeWindowHandle` 后 `PostMessage(0x00F5)` BM_CLICK。

### 3.3 插件打包两个技能

此前 `scripts/sync-qoder-plugin.mjs` 只同步 `skills/ai-browser-bridge`，`skills/platform-invoice-upload` 只存在于仓库目录，安装 Qoder 插件后技能列表里看不到它（本次会话需要人工回忆配方）。0.60.0 起：

- `scripts/sync-qoder-plugin.mjs` 改为同步 `['ai-browser-bridge', 'platform-invoice-upload']`（同步前清空目标技能目录，`--check` 逐技能校验文件列表与字节并拒绝多余技能目录，日志带 `skills=…`）。
- 插件 ZIP 内同时包含两份 `SKILL.md`，新会话即可发现 `ai-browser-bridge:platform-invoice-upload`。

---

## 四、P3：工具参数限制与站点适配（已写入 `skills/ai-browser-bridge/SKILL.md`）

1. `browser_eval` 的 schema 没有 `timeoutMs`（只有 `elapsedMs`）；有界等待用 `browser_eval_verified.timeoutMs` 或 `browser_wait_for`。
2. `browser_eval_verified` 的 `anyOf` 分支只接受 `textAppears` / `urlContains` / `elementLabelAppears`（分支可带 `stableForMs`）；`anyChange` 只在顶层，放进分支会被 schema 拒绝。
3. `browser_click_verified.timeoutMs` 上限 10000；`browser_wait_until_ready` 只收 `timeoutMs/idle/agent`，无 `tabId`。
4. `browser_at` 最多返回 8 个可交互元素；长表单（本站 21 个 input）用 `browser_eval` 按索引读，再用 `browser_at` ref 写。
5. 点击返回 `TIMEOUT_UNKNOWN` 或 `uncertain` 可能延迟生效（抽屉动画、SPA 重渲染）：先只读核实，再决定是否写；绝不原样重放。
6. Vue2 页面取组件实例用 `el.__vue__`；`__vueParentComponent` 是 Vue3 路径，取不到。

---

## 五、未构成问题 / 已验证可用

- `browser_upload_verified` 的 selector / inputIndex 在 `display:none` 文件输入上正常解析并派发（0.54.0 修复路径本次实站复验）。
- 0.59.0 开票期间服务/扩展一致，写操作全部走 `_verified`，未见 service-down 或重连。
- IDM 拦截下载时 `browser_downloads` 显示 `interrupted / USER_CANCELED / bytesReceived:0`，属接管而非失败；按 §1.2 确认后文件落盘完整。
- OFD 与 XML 压缩包不经 IDM、无弹窗，直接落盘；XML zip 解压在独立新建空目录并用 `python -I` 只读解析，未执行任何内容。

---

## 六、复现材料与关联

- `skills/platform-invoice-upload/SKILL.md §1.1 / §1.2`（站点配方与 IDM 脚本）
- `skills/ai-browser-bridge/SKILL.md`（Upload receipt semantics 0.60.0；Schema limits）
- `test/upload-verified-targets.test.js`（新增清空 input 回归测试）
- 业务归档（本机）：`J:\WorkAndData\双柏彝笙商城\60_店铺经营\销项发票\2026\合顺机械_20261229\销项发票归档说明_20261229.md`
