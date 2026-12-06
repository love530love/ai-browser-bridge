# Agent 接入与多角色协作现状

> 本文件有两个时间层：**2026-12-06 现状复核**（今天的实测，覆盖并纠正旧数字）和
> **2026-09-28 首次注册记录**（保留原文，不当今日事实读）。
> 冲突时以现状层为准；旧层只在追溯"当初注册在哪"时有价值。

## 一、现状复核（2026-12-06，实测）

### 1. 版本一致性

| 项 | 值 | 来源 |
|---|---|---|
| 服务 / MCP / 磁盘仓库 | `0.57.2` 三者一致 | `browser_health.toolSurface`：`mcpVersion` = `repoVersionOnDisk` |
| 扩展（两个宿主） | 均为 `0.57.2` | `browser_hosts` 的 `extensionVersion` |
| Qoder 插件缓存 | `…\plugins\cache\local\ai-browser-bridge\0.57.2`，`installed_plugins_v2.json` 只有这一条 | 直接读记录 |
| 工具面 | `toolCount:153`、`coreToolCount:24`、`staleToolSurface:false` | `browser_health.toolSurface` |
| 服务进程 | pid **61004**（16:01:58 +0800 起，取代 14:40 记录的 63788），`deploymentStale:false`、`extensionVersionSkew:false`、`actionRequired:[]`；上一进程 63788 在 ledger 里是 `unrecorded_exit`（无 exit/shutdown/intent 记录，属证据缺失，不等于崩溃），启动它的父进程 57676 已不存在 | `node src/cli.js status` / `service-history` |

旧文档写的"20 个工具 / 0.3.0"已过期约 130 个工具，别再照它判断能力边界。
`tools/list` 首批只是 core profile，**不在首批 ≠ 没有这个能力**（用
`browser_tool_search`，见 AGENTS.md §Tool discovery）。

### 2. 客户端注册实况

用只读脚本探测各家配置文件里是否声明 `ai-browser-bridge`（只判存在与键名，不读密钥值）：

| 客户端 | 配置位置 | 2026-12-06 实况 |
|---|---|---|
| Codex | `~/.codex/config.toml` | ✅ `mcp_servers.ai-browser-bridge` |
| Claude Code | `~/.claude.json` | ✅ |
| Cursor | `~/.cursor/mcp.json` | ✅ |
| WorkBuddy | `~/.workbuddy/mcp.json` | ✅（同文件另有 `browsermcp`） |
| Hermes | `F:/PythonProjects1/Hermes/config.yaml` | ✅ |
| **Qoder Desktop** | **不在 `~/.qoder/mcp.json`** | ✅ 经插件提供：`…/0.57.2/.mcp.json` → `${QODER_NODE_RUNTIME} ${QODER_PLUGIN_ROOT}/bin/launch-bridge.mjs` |

⇒ 纠正 2026-09-28 的遗漏：Qoder 侧**从来不是**手写 `mcp.json` 接入的，而是装插件。
所以 Qoder 实际跑的 MCP 代码是**插件缓存里的那一份**，不是仓库工作树；
改完源码不发插件、不重装，Qoder 会话里看不到（见 `RELEASE` 流程与
`docs/UPGRADE-OPERATIONS.md`）。插件缓存目前留着 0.48.0…0.57.2 共 8 个旧版本目录，
注册表只指 0.57.2，旧目录不影响加载，但排查"为什么某客户端版本不一样"时要记得它们存在。

### 3. 本机同时存在多个浏览器通道（会互相抢活）

已确认可见的通道：`ai-browser-bridge`（权威）、`agent-browser`（marketplace 插件
`agent-browser@qoder-marketplace 0.31.1`）、`chrome-devtools`、`playwright`。
仓库约定（AGENTS.md）：**桥是唯一浏览器通道**，桥报错/缺工具/定位失败都**不构成**换通道的授权；
换通道要用户显式批准，且只批准他说的那一个。多开一个 Playwright 会绕开用户已登录的 Chrome，
把"这个站要不要登录"变成新的未知。

### 4. 宿主实况：`primaryHostId` 不是默认目标（今天正在发生）

```
defaultHostId  h-0b47a521c4384e90beb4   kind=generic          chrome.exe        ext 0.57.2  Chrome 156.0.8078.49
primaryHostId  h-b76b872f85d347a49e00   kind=agent_embedded   ChatGPT.exe       ext 0.57.2  Chrome 158.0.8127.108
selectionRequired false
selectionReason   "Preferred generic host …; agent-embedded browsers rank last because they usually lack the operator's site sessions."
```

这是 `docs/MULTI-HOST-TARGETING.md` 描述的那个故障的现行实例：**内置浏览器先连上、占了
`primaryHostId`**，而它没有用户登录态。谁读 `primaryHostId` 当默认目标，就会把操作打进
ChatGPT 的内置浏览器。规则：省略 `hostId` 时以 `defaultHostId` 为准；要绑宿主就显式传
`hostId`；`selectionRequired:true` 时先看清候选再动写操作。

### 5. 身份与租约的真实使用情况（决定"要不要治理"的前提）

`.local/audit.jsonl` 全量 38,885 行聚合：

| agent | 调用数 | 被拒 |
|---|---|---|
| （空，未署名） | 38,829（99.85%） | 0 |
| `coordinator` 23、`reader` 11（9 拒）、`judged` 6（3 拒）、`workbuddy` 5、`scoped` 5（3 拒）、`ghost` 3、`formbot` 2（1 拒）、`bounded` 1 | 合计 56 | 16 |

少量署名基本来自测试夹具，16 条拒绝与夹具一致。`status` 也在说同一件事：
`No registered agents: named agents run unpoliced`、`requireAgentIdentity:false`、
`tabLeases:[]`、`activeCount:0`。

⇒ **结论：桥的多角色隔离目前不是"配了但没生效"，而是"根本没人用"**。
真实并发是"多个客户端各自匿名连同一个服务"。所以本轮**没有**往 `.local/agents.json`
里登记名单：登记不会新增任何实际约束（调用仍匿名通过 `registered:false, open:true` 这条路），
只会让下一位读者误以为已经治理过了。要治理，先让各方真的开始署名传 `agent`。

### 6. 若要登记，必须先知道的两个坑

1. **`DEFAULT_AGENT_SCOPES` 不含 `upload`**（`src/policy.js:18`，
   `SCOPES = ['read','write','lease','upload']`，`src/policy.js:17`）。
   `browser_upload` / `browser_upload_verified` 要求 `upload` 域
   （`src/policy.js:40`）。一旦登记而没手写 `scopes`，该 agent 的**上传能力立刻变
   `agent_scope_denied`**（`src/policy.js:170`）——商标/政务类自动提交正依赖上传。
   登记要给全：`{"scopes":["read","write","lease","upload"]}`。
2. **`origins` / `tools.allow` 是收口开关**：设了 `origins` 就限住导航站点；
   `tools.allow` 非空即**白名单**（列出的以外全拒）。不确定就别设。
   `queuePriority` 保持 0（默认）；它是调度偏置，不是安全边界（`src/policy.js:73-76` 原话）。
   不要把 `requireAgentIdentity` 打开——那会让所有匿名调用直接失败，影响本机每一个客户端。

命令面：`node src/cli.js agent list | show NAME | set NAME <JSON|--stdin> | remove NAME`；
写 `.local/agents.json`，**下一次调用即生效，无需重启服务**（`src/cli.js:339-342`）。

### 7. 多角色共用一个 Chrome 的最小约定（今天就能用，不依赖登记）

0. **每次调用都带 `agent`，不只是 claim 的时候**。归属审计、tab 租约、scope 判定读的都是
   同一个入参字段（`src/server.js:541` 取 `args.agent`，`src/server.js:788` 原样写进
   `.local/audit.jsonl`）；不带就是匿名——12-06 全量 38,885 行审计里 **99.85% 没有署名**，
   这条约定缺的正是这一步。名字用各家在 AEP 的登记身份，跨会话保持稳定。
   已同步写进 `skills/ai-browser-bridge/SKILL.md`（该文件是 `computeBuildIdentity()`
   的契约输入，见 `src/build-identity.js:11-12`，改它会让运行态 `build_stale`）。

1. **写前先 claim**：`browser_claim_tab {tabId, agent, wait:false}`。TTL 默认 120s
   （`src/leases.js:11`），自己的后续写操作会自动续（`src/leases.js:258-264`），
   读操作算心跳但不要求持照（`src/leases.js:268-276`）。
2. **读到 `status:"waiting"` + `reason:"tab_write_lease_conflict"` 是等待，不是失败**：
   按回执 `nextPollTool:"browser_tab_lease"` 轮询，等持有方释放或过期，再用**同一个
   `agent`** 重试（`src/leases.js:140-162`）。不要改名字绕过，更不要换通道。
3. **同一 tab 永远互斥，不同 host 互不影响**（AGENTS.md §Scheduling）。
   需要并行就各开各的 tab，而不是抢同一个。
4. **排队时先问 `browser_agent_advice`**（只读、不入队），它给
   `proceed|wait|diagnose|plan|switch_host|start_browser|stop` 和等待估计。
5. `uncertain` 的写**永不重放**；先回读页面确认。

### 8. 复核命令（全部只读）

```bash
cd /k/PythonProjects5/AI-Browser-Bridge
node src/cli.js status                     # 版本一致 / actionRequired / tabLeases / agentPolicy
node src/cli.js call browser_hosts '{}'    # hostId、hostKindObserved、defaultHostId
node src/cli.js call browser_health '{}'   # toolCount、coreProfile、staleToolSurface
node src/cli.js agent list                 # 预期 []（未登记）
node src/cli.js processes                  # 进程清单，只报告不杀
```

注意 `node src/cli.js call X` 的真实载荷在返回 JSON 的 `result` 字段里，顶层只有
`{"result": …}`；直接取 `j.version` 会得到 `undefined`，这不是服务异常。

## 二、历史：2026-09-28 首次注册（原文保留）

日期：2026-09-28。服务名统一为 ai-browser-bridge。所有客户端使用本机 Node 启动本项目 src/mcp.js，无模型配置、无新增 API key；认证由桥接客户端自动读取本机私有文件。原配置已在原路径旁保存 .aib-backup-时间戳 备份。

| 客户端 | 注册位置 | 当时证据 |
|---|---|---|
| Codex | C:/Users/love/.codex/config.toml | 官方 CLI add 成功；get 显示 enabled=true、stdio |
| Claude Code | C:/Users/love/.claude.json，user scope | 官方 CLI get 显示 Connected |
| Cursor | C:/Users/love/.cursor/mcp.json | 写入并解析成功；0.3.6 使用该条目应发现 20 个工具 |
| WorkBuddy | C:/Users/love/.workbuddy/mcp.json | 保留原有条目；0.3.6 使用该条目应发现 20 个工具 |
| Hermes | F:/PythonProjects1/Hermes/config.yaml | 按实际 HERMES_HOME 注册；0.3.6 应发现 20 个工具 |

浏览器连接状态：桥接和扩展均已升级为 0.3.0，connected=true。上述证明配置与协议连接；不代表所有升级前已打开的客户端会话已经热加载新增工具，Cursor/WorkBuddy 的既有桌面会话仍可能需要刷新 MCP 或重开会话。

使用：在客户端刷新 MCP 工具或重启客户端并新开会话；若客户端提示启用该服务器，正常启用即可。向 Agent 说："使用 ai-browser-bridge 查看浏览器标签页，然后按我的任务操作。"无需再运行 agent.ps1，无需配置插件内模型。各客户端原有工具权限规则保持原样；避免多个 Agent 同时修改同一页面。

复核脚本：scripts/verify-agent-registration.mjs；结果：output/agent-registration/config-probe.json。
Codex 官方 MCP 文档：https://developers.openai.com/codex/mcp
