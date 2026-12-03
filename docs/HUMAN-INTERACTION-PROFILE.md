# 交互拟人化、真实信号与不阻滞返回（0.57.0）

> 状态：`humanize` 默认关闭；`browser_interaction_context` 只读；失败/不确定/assist 分支返回结构化 handoff。

## 分工（用户明确口径）

- **接入 agent 负责边界判断**：安全、合规、风控含义与是否继续，全部由调用本桥的 agent 决定；它自带审查机制。
- **桥负责能力与证据**：把用户真实浏览器里能做的事做足，诚实返回所见、所得与未完成原因；不替 agent 做安全审查，不因自身判断挂起任务。
- **设备/身份信号必须是用户真实的**：桥只读当前浏览器暴露的值，不伪造、不随机化、不改写指纹、UA、`navigator.webdriver`、TLS 或设备信息。
- **不允许桥自己造成阻滞**：能力不足时给出坐标、截图、原因、下一步工具与结构化 handoff，让接入 agent 能继续决策。

## `humanize`：交互质量参数

| 动作 | 默认 | `humanize:true` |
|---|---|---|
| `browser_fill` | 一次 tick 写入整段文本 | 逐字符写入，间隔带抖动，每字符一次 `input` 事件，最后一次 `change` |
| `browser_scroll` | `scrollBy` 瞬时跳变 | 3–12 步 easeInOutQuad，步间 14–32ms 抖动，落点精确等于目标偏移 |
| `browser_synthetic_swipe` / CDP drag | 线性插值，一次同步 tick | 按下后停留 60–140ms，中间点缓动 + 亚像素抖动，释放前再停留 40–100ms，端点不漂移 |

设计原则：**端点精确、结果可验证、降级可解释**。缓动只作用于中间过程，最终坐标/值一定等于调用方要求的值。`humanize` 只改变交互形状，不改变动作结果，也不代表任何站点会接受结果——是否继续由接入 agent 判断。

```json
{ "tool": "browser_fill", "args": { "tabId": 7, "ref": "s3:12", "text": "李富强", "humanize": true } }
```

```json
{ "tool": "browser_slider_solve_verified", "args": { "tabId": 7, "humanize": true } }
```

## `browser_interaction_context`：真实信号自检

只读返回当前文档可观测的真实信号，不写页面、不切前台、不伪造身份：

```json
{ "tool": "browser_interaction_context", "args": { "tabId": 7, "includeFrames": false } }
```

返回要点：

- `signals.document`：URL、origin、标题、`visibilityState`、`hasFocus`、`readyState`、语言、字符集。
- `signals.viewport` / `signals.screen`：内宽高、滚动偏移、DPR、`visualViewport`、屏幕与可用区域、色深、方向。
- `signals.navigator`：`userAgent`、vendor、platform、languages、hardwareConcurrency、deviceMemory、maxTouchPoints、`webdriver`、UA-CH brands。
- `timezone` / `connection` / `media`：时区、有效连接类型、深色模式与减少动态效果偏好。
- `activeElement`：标签、类型、role、label、值长度与是否私密；**不返回值本身**。
- `includeFrames:true` 时列出 frame；跨域无法读取的 frame 标 `accessible:false`，不猜测内容。
- `authenticity.fabricated:false`、`modifiedByBridge:false`，并说明这是页面可观测信号，不等于物理硬件身份证明。
- `notes`：隐藏文档、webdriver 标志、减少动态效果等事实提示，交给接入 agent 解释。
- `handoff`：`blocking:false`、`decisionOwner:"calling agent"`、建议的下一步工具。

## 结构化 handoff：不让 agent 停在这里

滑块/验证码工具在失败、不支持、不确定和 assist 分支都会返回：

- `handoff.blocking:false`：明确此结果不是任务终止；
- `handoff.decisionOwner:"calling agent"`：继续与否由上层 agent 决定；
- `handoff.nextTool` / `handoff.nextTools` / `handoff.args`：可直接接续的工具与参数；
- `handoff.rationale` / `handoff.evidence`：为什么停在这一步、观察到什么；
- 保留 `recommendedNextAction` 作为向后兼容的自然语言说明。

`mode:"assist"` 返回计算出的 start/end、相关系数、置信度、截图与 probe，但**不派发拖动**；调用方可据此自行接续，桥不宣称已通过。

## 隐藏标签页会降级，并如实说明

隐藏文档会节流 `setTimeout`（最短 1s），逐字符/缓动循环会拖到超时。因此：

- `browser_fill` 在隐藏文档回退一次性写入，返回 `humanize:false` + `humanizeSkipped:"hidden_document"`；
- `browser_scroll` 同理，另有 `delta_too_small`（<60px 没有可缓动的空间）；
- `browser_synthetic_swipe` 在隐藏文档保持单次同步 tick（`synchronous:true`），因为同步 tick 正是隐藏标签下唯一可靠的路径；
- `browser_interaction_context` 会返回 `visibilityState` 与隐藏文档提示，仍可正常读取。

**不会**为了拟人而把隐藏标签强行拉前台——是否要求可见由调用方决定。

## 实测数据（0.57.0）

- `test/humanize.test.js` 7 项：5 字符文本 → 5 次 `input` + 1 次 `change`；隐藏文档回退；600px 滚动精确落点；拖动 140px ≥16 次 mousemove 且端点精确。
- `test/interaction-context.test.js` 5 项：真实信号读取、隐藏文档与 webdriver 提示、跨域 frame 不猜测、工具注册/索引/worker 接线、结构化 handoff 契约。
- 全量回归见 `CHANGELOG.md` 0.57.0 段。

## 与其它能力的关系

- 与 `mode:"assist"` 互补：`humanize` 让自动派发更接近一次正常操作，`assist` 把最后一步交回调用方。
- 与 `_verified` 契约不冲突：拟人化只改变派发过程，成功判据仍是独立观察到的结果。
- 与真实信号快照配合：agent 先读 `browser_interaction_context` 了解用户真实环境，再决定用 `humanize`、`assist` 还是视觉/坐标路径；桥全程不阻断。
