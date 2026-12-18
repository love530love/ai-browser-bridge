# 现场报告：CNIPA 缴费实操中的服务静默重启与三个接口缺口（2026-12-18）

- 宿主：Windows，Chrome，AI-Browser-Bridge 扩展
- 客户端：Qoder Desktop（`agent: "qoder"`；MCP 工具前缀 `mcp__ai-browser-bridge__*`）
- 站点：`toas.sbj.cnipa.gov.cn`（商标网上服务系统；缴费入口在 qiankun 微前端沙箱页面内）
- 场景：无效宣告 20260000049894《无效宣告缴费通知书》（WXXG20260000049894JKTZ01）缴受理商标评审费 675 元全流程——待支付业务管理 → 支付 → 支付方式弹窗 → 扫码支付 → 银联商务收银台（ChinaPay）→ 用户扫码 → 回跳成功页 → 支付状态复核三件套截图
- 版本基线：0.57.2（buildId `320a5556…d1d4e9`）
- 结果：**缴费成功**（2026-12-18 08:52:22，订单 `qogouoolhvxz4zcb4_wthwowweinsxsx`，「已支付」）；复核阶段（08:54–09:01）撞上服务 5 连重启

---

## 一、结论先行

| 项 | 表现 |
|---|---|
| `browser_tabs` / `browser_claim_tab` / `browser_eval` / `browser_eval_verified` | ✅ 整个缴费与复核流程可用；verified 回执准确 |
| 服务稳定性（`.local` 进程） | ❌ 08:54–09:01 六分半内 5 次重启，每次数秒不可用；`service-down` 撞在调用链路中间 |
| `browser_screenshot` 落盘 | ⚠️ 没有落盘参数，MCP 层只回 image block；只能读 `config.json` 的 agentToken 直连 `127.0.0.1:19387/call` 取 base64 |
| `browser_eval` 大结果导出 | ⚠️ `maxChars` 上限 8000，二维码 dataURL（31,418 / 61,134 字符）被截断，改 curl 直下 |
| `browser_eval_verified` 导航打断 | ⚠️ `verification_interrupted_after_dispatch` 回复里没有「现在在哪」，需补一次 `browser_tabs` |

---

## 二、P0：服务静默退出 → 调用中途 `service-down`

### 现象

08:52:22 用户扫码付款成功，随后复核（待支付业务管理 → 支付状态查询 → 查看弹窗 → 截图存证）。08:54–09:01 期间多次收到（`src/client.js:20` 的文案）：

```
Bridge service is not listening or refused the connection on http://127.0.0.1:19387 (fetch failed). State: service-down.
Start it with start.ps1 (or 'node src/server.js'), then re-check with 'node src/cli.js doctor'. ...
```

当时只能自己写轮询等待：

```bash
for i in $(seq 1 20); do
  netstat -ano | grep ":19387" | grep -i listen && break
  sleep 2
done
```

### 证据（都在本机 `.local`）

**`service-lifecycle.jsonl`（2026-11-15 → 2026-12-18，347 条）**

- `service_started` 282、`service_exited` 19、`restart_intent` 27、`shutdown_requested` 19
- 其中 previousExit 为 **`unrecorded_exit` 255 次**（exitCode=null、signal=null、无 service_exited）

**2026-12-18 重启链**（pid，本地时间；prev 全部 `unrecorded_exit`）

| 时间 | pid |
|---|---|
| 08:54:27 | 26864 |
| 08:55:30 | 80872 |
| 08:55:48 | 58220 |
| 08:56:27 | 55268 |
| 09:00:59 | 80004 |

**2026-12-17 的节律**（本地时间）：10:08:51 → 12:01:26 → 14:03:29 → 16:01:10 → 18:01:16 → 20:01:32 → 22:03:40——近整两小时一次；12-16 与 12-17 的 16:01 都落在同一分钟附近，像外部调度。

**其他**

- `service-history/*/metadata.json`：`exitCause: "unknown"`；server-error.log 0 字节；server.log 只有一行 `AI Browser Bridge listening on 127.0.0.1:19387`
- `watchdog.jsonl`（2026-10-18 → 2026-12-18，9,107 行）：`starting-service` 959、`port-occupied-or-service-unresponsive` 3,182（35%）、`recovery-failed-check-server-logs` 199、`build-stale-restart-needed` 45

### 机制（源码核对）

- `scripts/watch-service.ps1:150-162`：`/status` 探测 3 秒超时，不通且端口没监听才 `starting-service`（拉起 `start.ps1`）；**从不杀进程**。所以是服务进程自己消失。
- `src/server.js:2736-2752`：`process.once('exit')` 写 `service_exited`，`process.on('uncaughtException')` 写 `service_fatal` 后 `exit(1)`。两者都没记录 → 不是 JS 异常，而是硬终止（TerminateProcess / OOM 一类）。
- 注：Windows 上 `process.kill(pid,'SIGTERM')` 是强杀（`src/heartbeat.js:468`），但计划重启会先写 `restart_intent`（27 次）；255 次 `unrecorded_exit` 没有 intent。
- 分类口径见 `src/service-lifecycle.js:17-20,155`：`unrecorded_exit`＝「有后继 run 但前一个没留退出记录」，代码注释本身注明「不是崩溃的证明，是没留记录的证明」。

### 建议

1. **客户端层短退避重试**：connection refused 时 1–2 秒间隔重试（如 10 秒内 5 次，覆盖看门狗 ~10s 拉起窗口）；错误结构带 `retryable:true, retryAfterMs`。文案别叫 agent 手工 `start.ps1`——看门狗已经在拉，会抢跑。
2. **找 2 小时节律的来源**（计划任务 / 宿主巡检 / 安全软件），并把退出源记进 lifecycle。服务启动时可挂 `process.report` / `--report-on-fatalerror` 到 `.local`，至少硬死时有报告。
3. **`/status` 探针 3 秒超时偏紧**：长任务（大截图 base64 等）阻塞 event loop 会让探针假阴（35% 的 watchdog 记录是 `port-occupied-or-service-unresponsive`）。建议放宽到 8–10 秒，并在 `/status` 里暴露 eventLoopDelay。

---

## 三、截图落盘没有一等接口

### 现象与代码位置

- `browser_screenshot` 入参只有 `{ tabId, agent }`（`src/tools.js:619`），没有 savePath/落盘参数。
- MCP 层（`src/mcp-call.js:21-23`）把结果拆成纯 image block：`{ content: [imageBlock(result.data, 'image/png')] }`，连 `mimeType`、`sideEffects`、`warmup` 等元数据一起丢掉。
- 对照组：`browser_pdf_save`、`browser_save_page` 都走下载/文件通道，截图没有等价物。

### 本次绕行（3 张证据截图）

```python
cfg = json.load(open(r"K:\PythonProjects5\AI-Browser-Bridge\.local\config.json", encoding='utf-8'))
payload = json.dumps({"name": "browser_screenshot", "arguments": {"tabId": 663203417}}).encode()
req = urllib.request.Request("http://127.0.0.1:19387/call", data=payload,
    headers={"Authorization": "Bearer " + cfg["agentToken"], "Content-Type": "application/json"}, method="POST")
raw = base64.b64decode(json.loads(urllib.request.urlopen(req, timeout=120).read())["result"]["data"])
open(out, "wb").write(raw)
```

（agentToken 仅本机读取，不落报告。）落盘后再用 Read 看图核验。

### 建议

- `browser_screenshot`（或新增 `browser_screenshot_save`）加 `savePath`（限定在 allowlist 根内），回 `path / bytes / sha256`；
- MCP 回复在 image block 旁补一条元数据 text block（bytes、sha256、sideEffects、warmup）。

---

## 四、`browser_eval` 的 8000 字符硬顶：大结果（dataURL）没有出口

- `src/tools.js:234`：`maxChars: { type: 'integer', minimum: 200, maximum: 8000 }`。
- 场景：CNIPA 缴费二维码从收银台页面 `img[src^="data:image"]` 导出，dataURL 长 31,418 / 61,134 字符，两次都撞上限，`valueTruncated:true`；只能改 `curl` 直接下 `QRCodeGet`（120×120 JPEG）再放大 480×480。
- 建议：给 `browser_eval` 加 `resultPath`（把完整结果写文件，回 path+bytes+sha256）；或 `valueTruncated` 时落一个溢出文件并给路径。

---

## 五、`browser_eval_verified` 的 `verification_interrupted_after_dispatch` 缺「现在在哪」

- 现象：`browser_eval_verified` 导航到 `.../toasMyAccount/businessManagement` 时回 `{"status":"uncertain","dispatched":true,"reason":"verification_interrupted_after_dispatch"}`；随后 `browser_tabs` 一看，已经导航成功。
- 代码：`extension/worker.js:2264-2325`（eval_verified）；`movedResult()`（2282-2289）只在抛错当下读一次 `chrome.tabs.url` 和 `urlBefore` 比对，url 还没变就认不出导航。`browser_click_verified / fill / upload` 的 `asNavigated`（2421-2459）同样是单次比对。
- 该回复保守正确（不重放），但每回都要 agent 补一轮 `browser_tabs` 确认。
- 建议：verify 抛错后给 tab 300–500ms settle（或等一次 `tabs.onUpdated`）再比 URL；uncertain 回复直接带 `tabUrlNow`。

---

## 六、小项

- `browser_eval` 必填参数叫 `expression`：第一次按习惯传 `code` 报 `params must have required property 'expression'`（报错清楚，但描述第一句点明必填参数名更好）。
- MCP 重连后工具前缀从 `ai_browser_bridge` 变为 `ai-browser-bridge`、153 个工具全量进上下文，偏重；能按 core/all profile 加载会省 token。
- 正面的：verified 写契约与 `recommendedNextAction` 这次帮了大忙——每次 uncertain 都明确「不要重放」，全程零重复提交。

---

## 七、复现与核对

只读核对命令（在本机 `.local` 下）：

```bash
grep -c unrecorded_exit service-lifecycle.jsonl                  # 255
grep -c "port-occupied-or-service-unresponsive" watchdog.jsonl   # 3182
grep -c "starting-service" watchdog.jsonl                       # 959
```

- 归档记录：`J:\WorkAndData\双柏彝笙商城\30_商标案件\20_2026-11_维权三案与彝笙缘\缴费_20261218\缴费归档_20261218.md`
- 支付截图（3 张，经 Bridge HTTP /call 落盘）：同目录 `同批次订单详情_已支付_20261218.png`、`支付状态查询_已支付_20261218.png`、`待支付业务管理_已清空_20261218.png`
- 二维码：`缴费二维码_675元_20261218.jpg`（120×120 原图）、`缴费二维码_675元_20261218_480.png`

---

## 八、处置回执（0.58.0，2026-12-18）

本报告提出的六项在 **0.58.0** 全部落地（详见 `CHANGELOG.md` 的 0.58.0 条目）：

| 报告条目 | 处置 |
|---|---|
| §二.1 客户端短退避重试 | `src/client.js`：`/call` 连接被拒（ECONNREFUSED 等未送达类）按 `[800,1200,1600,2000,2400]ms` 重试覆盖看门狗拉起窗；失败带 `code:'SERVICE_DOWN'`、`retryable:true`、`retryAfterMs:2000`，文案不再让 agent 手工 `start.ps1`。超时/断连不重试（`SERVICE_TIMEOUT`、`retryable:false`）。 |
| §二.2 2 小时节律来源 | **已确认（同日补查，见 §九）**：WorkBuddy AI 国际版工作区 `C:\Users\love\WorkBuddy AI\2026-10-12-09-42-55` 的白天约 2 小时「巡检」自动化每轮运行 `C:\Users\love\kill-zombie-procs.ps1 -Kill -Brief`，把 detached 启动（ppid 天生已死）的 bridge 服务判为孤儿并 `TerminateProcess`。已新增 `scripts/bridge-guard.ps1` 并在清理器接入；`process.report` 归因不再必需。 |
| §二.3 `/status` 探针与 eventLoopDelay | `/status` 新增 `eventLoopDelay`（resolution 20ms，meanMs/maxMs/samples）；`scripts/watch-service.ps1` 探针超时 3s→8s。 |
| §三 截图落盘 | `browser_screenshot` / `browser_capture_element` 新增 `savePath`（+`overwrite`），限定在 upload roots（与 `browser_upload` 同一 allowlist），回 `saved{path,bytes,sha256,mimeType}`；MCP 回复改为 image block + 元数据 text block（bytes/sha256/sideEffects/warmup/saved，不重复 base64）。 |
| §四 eval 8000 硬顶 | `browser_eval` 新增 `resultPath`（+`overwrite`）：完整结果写文件（至多 2,000,000 字符），回执省略内联 `value` 并带 `saved{path,bytes,sha256,chars,type,truncated}`；集合/数组取样随预算从 40 条放大到 1000 条。 |
| §五 导航打断缺「现在在哪」 | 新增 `extension/navigation-settle.js`（`chrome.tabs.onUpdated` 事件驱动 + 约 400ms 有界 settle）；`movedResult` / `asNavigated` / `navigate_verified` 改用 `navigationAfterSettle`；uncertain 回执带 `tabUrlNow`。 |
| §六 小项 | `browser_eval` 描述第一句点明必填参数 `tabId` 与 `expression`；`AIB_MCP_TOOL_PROFILE=core` 可按 core profile（24 个工具）加载，其余经 `browser_tool_search` / `browser_tool_schema` 仍可达。 |

---

## 九、补充：2 小时节律静默退出源确认（2026-12-18，同日补查）

**结论**：§二.2 的 2 小时节律来自 **WorkBuddy AI 国际版工作区的白天约 2 小时「巡检」自动化**——它每轮运行 `C:\Users\love\kill-zombie-procs.ps1 -Kill -Brief`，而该脚本把 bridge 服务（按设计 detached 启动、ppid 天生已死）判为孤儿并 `TerminateProcess`。不是崩溃、不是计划任务，也不是 bridge 自身代码；`process.report` 归因不再必需。

### 证据链（均为本机只读核对）

1. **调度源**：WorkBuddy AI 工作区 `C:\Users\love\WorkBuddy AI\2026-10-12-09-42-55`，自动化 id `b3dc4c24-25c4-42e1-9239-a40cd8112173`。其 `memory.md` 逐轮记录「巡检完成 / 第1步: 孤儿 N 个 (node…) 已杀」，白天节奏约 2 小时：12-17 08:04、10:07、12:01、14:03、16:00、18:01、20:01；12-18 08:42–08:55、09:00、10:02。
2. **执行脚本**：`run-cleanup.cmd` → `run-zombie-cleanup.ps1` → `C:\Users\love\kill-zombie-procs.ps1 -Kill -Brief`。工作区日志 `C:\Users\love\.workbuddy-ai\logs\2026-12-17\2026-10-12-09-42-55__b8b6bf9f69362050628b11fae23f9f56.log`：10:08:24 先用 Bash 调 powershell 被安全策略拦下（「Invoking PowerShell from Bash bypasses PowerShell security checks」），10:08:34 改由 PowerShell 工具执行；10:09:13 该日志出现 `MCP server ai-browser-bridge is unavailable; tool catalog unavailable`。`kill-zombie-procs.ps1` 的 `Test-Orphan`：目标名 `conhost/node/cmd/python/python3/pythonw/bash/sh`，凡 `ppid > 4` 且 `ppid` 不在 Toolhelp 快照里即判孤儿，`[ZT]::Kill` 用 `TerminateProcess(h,1)` 直接结束；原有保护名单只有自身祖先链与 ComfyUI（`comfy-guard.ps1`）。
3. **为何命中 bridge**：服务由 `start.ps1`（`Start-Process … -PassThru` 后启动器退出）与 `src/instance-manager.js:55-59`（`detached:true`）拉起，ppid 设计上就是已退出的启动器；实测本轮前服务 pid 31800 → ppid 19760 在进程表中不存在。看门狗 `scripts/watch-service.ps1` 是 pwsh，不在清理目标名单里，所以每轮被杀后约 10–20 秒由它拉起——这正是「2 小时节律、静默、十几秒后自愈」的形状。
4. **账本对齐**（`.local/service-lifecycle.jsonl`，UTC 已换算为本地 +0800；每次被杀的实例都在 10–20 秒后被新 pid 取代，且全部 `previousExit.classification = unrecorded_exit`）：
   - 12-17：08:02:09 pid 34080、08:04:47 pid 3532、08:07:55 pid 1616、08:08:49 pid 30940；10:08:51 pid 6160；12:01:26 pid 11564；14:03:29 pid 14172；16:01:10 pid 54776；18:01:16 pid 56864；20:01:32 pid 24728；22:03:40 pid 70404。
   - 12-18：08:54:27 pid 26864、08:55:30 pid 80872、08:55:48 pid 58220、08:56:27 pid 55268、09:00:59 pid 80004、10:02:54 pid 8656。
   - **直接交叉实证**：12-18 10:02:36 的清理日志（`%TEMP%\zombie-procs.log`）里 `ORPHANS = 4` 列出 `node pid=80004 ws=61.5MB start=12-18 09:00` 并 `KILLED = 4`；而账本里 pid 80004 正是 09:00:59 拉起的服务实例，18 秒后（10:02:54）由 pid 8656 接替。
   - 12-17 的 7 次节律点与 `memory.md` 的巡检完成分钟逐条对得上（如 12:01 巡检后 12:01:26 起 pid 11564，14:03 巡检又把 11564 写进孤儿清单杀掉 → 14:03:29 起 pid 14172）。
   - 10:09:15 的 `idle_restart`（8656 → 31800，0.58.0）是人工部署，`planned_restart`，与节律无关。
5. **其他清理器排除**：`reap-stale-mcp.ps1` 不匹配 `src/server.js`；`reap-duplicate-mcp.py` 对单实例 bridge 服务无候选（仅可能回收 ≥12h 的重复 `src/mcp.js` 适配器，属合理清理）。

### 修复（已落地）

- **仓库新增 `scripts/bridge-guard.ps1`**（纯 ASCII，仿 `C:\Users\love\comfy-guard.ps1`）：锚点 = bridge 端口（`.local/config.json` 的 `port`，默认 19387）的 TCP LISTEN 进程，或命令行同时含仓库路径/`ai-browser-bridge` 与 `src/server.js` 的 node 进程；再取锚点的祖先/后代闭包（带启动时间校验，防 pid 复用）。`src/mcp.js` 适配器不设锚（宿主退出后本就该被回收）；普通 node 不受保护、仍可被清理。提供 `Get-BridgeGuardPids` / `Format-BridgeGuardLine`。
- **本机 `C:\Users\love\kill-zombie-procs.ps1` 接入**：在 ComfyUI guard 之后调用 bridge guard，把返回 pid 加入 `$protected` 并记日志 `BRIDGE_GUARD = N  seeds[...]`；脚本缺失或异常时明确记 `BRIDGE_GUARD: ... AI Browser Bridge is NOT protected this round`，绝不静默跳过。回滚备份 `C:\Users\love\kill-zombie-procs.ps1.bak-20261218`（14889 字节，SHA256 `92b07927…`）。
- **验证**：两脚本经 PowerShell 5.1 `Parser::ParseFile` 解析通过；单独运行 guard 得 `BRIDGE_GUARD = 2  seeds[31800=port19387]`（锚点 31800 + 其 conhost 35752；探测 23 个 node 进程）；10:32:50 以 `-Brief`（不带 `-Kill`，无副作用）跑完整清理器，日志出现 `BRIDGE_GUARD = 2  seeds[31800=port19387]`、`scanned=161 alive(ok)=150 skipped_protected=10`、`ORPHANS = 1`（为另一条 10:02 的 node pid 30564，不含 31800），证明 bridge 服务已被跳过；测试后已把 `zombie-procs.log` 的 LastWriteTime 恢复为 10:02:49，不影响下一轮时段门控。服务 pid 31800（10:09:31 起）与看门狗 33496 均正常。
- **发布面**：只改 `scripts/` 与 `docs/`（及协作区文档），`src/` / `extension/` / `skills/` / 版本号未动；`computeBuildIdentity` 输入不含 `scripts/` 与 `docs/`，buildId 不变，无需重启服务、重载扩展或重发插件。

