# 交互拟人化（`humanize`）——能力说明与边界

> 版本：0.56.0　状态：已实现，默认关闭，由调用方按需开启。

## 这是什么

`humanize` 是一个**交互质量参数**，改变动作的"形状"，不改变动作的结果：

| 动作 | 默认 | `humanize:true` |
|---|---|---|
| `browser_fill` | 一次 tick 写入整段文本 | 逐字符写入，间隔带抖动，每字符一次 `input` 事件，最后一次 `change` |
| `browser_scroll` | `scrollBy` 瞬时跳变 | 3–12 步 easeInOutQuad，步间 14–32ms 抖动，落点精确等于目标偏移 |
| `browser_synthetic_swipe` / CDP drag | 线性插值，一次同步 tick | 按下后停留 60–140ms，中间点缓动 + 亚像素抖动，释放前再停留 40–100ms，端点不漂移 |

设计原则：**端点精确、结果可验证、降级可解释**。缓动只作用于中间过程，最终坐标/值一定等于调用方要求的值。

## 怎么用

```json
{ "tool": "browser_fill", "args": { "tabId": 7, "ref": "s3:12", "text": "李富强", "humanize": true } }
```

```json
{ "tool": "browser_scroll", "args": { "tabId": 7, "deltaY": 600, "humanize": true } }
```

```json
{ "tool": "browser_slider_solve_verified", "args": { "tabId": 7, "humanize": true } }
```

## 隐藏标签页会降级，并如实说明

隐藏文档会节流 `setTimeout`（最短 1s），逐字符/缓动循环会拖到超时。因此：

- `browser_fill` 在隐藏文档回退一次性写入，返回 `humanize:false` + `humanizeSkipped:"hidden_document"`；
- `browser_scroll` 同理，另有 `delta_too_small`（<60px 没有可缓动的空间）；
- `browser_synthetic_swipe` 在隐藏文档保持单次同步 tick（`synchronous:true`），因为同步 tick 正是隐藏标签下唯一可靠的路径。

**不会**为了拟人而把隐藏标签强行拉前台——前台切换是另一条边界。

## 它不能做什么

- **不保证通过任何站点的风控**。风险引擎看的是 IP 信誉、账号历史、设备与 TLS 指纹、跨会话行为基线，这些不在浏览器扩展的可控范围内。`humanize` 只改善"交互层看起来是否像一次正常操作"，不改变这些信号。
- **不伪造设备/身份信号**：不做 canvas/WebGL/audio 指纹随机化，不篡改 `navigator.webdriver`，不做 TLS/HTTP2 指纹伪装。原因有两条：真实浏览器里做不到；以及一旦伪造，桥输出的证据就不再可信。
- **不接第三方打码服务**。验证码走 `assist` 模式交回人工，或由调用方自己的 agent 决策。

## 实测数据（0.56.0）

`test/humanize.test.js` 7 项，跑真实 `pageOperation`：

- 5 字符文本 → 5 次 `input` + 1 次 `change`，`humanizeSteps:5`，`persisted:true`；
- 隐藏文档 → 1 次 `input`，`humanizeSkipped:"hidden_document"`；
- 600px 滚动 → 多次 `scrollBy`，最终 `scrollY` 精确 600；
- 拖动 140px → ≥16 次 `mousemove`，末点 `clientX` 精确等于端点。

全量回归见 `CHANGELOG.md` 0.56.0 段。

## 与其它能力的关系

- 与 `mode:"assist"` 互补：`humanize` 让自动派发更接近一次正常操作，`assist` 在站点仍然拒绝时把最后一步交给人。
- 与 `_verified` 契约不冲突：拟人化只改变派发过程，成功判据仍是独立观察到的结果，不因为"看起来像人"就报告成功。
