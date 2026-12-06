# 现场报告：易盾滑块 `image_source_not_found` 根因与修复方案

> 日期：2026-12-03　版本基线：0.54.0（commit 9ba1ce0 / 7464155）
> 触发场景：Moka 社招（Tesla / Kimi）提交时弹出易盾滑块，`browser_slider_solve_verified` 返回 `image_source_not_found`；7 岗投递中 3 次滑块、1 次扫码全部由用户手动完成。
> 本文只做**诊断与方案**，未改动任何生产代码。证据均来自源码逐行核对，非推测。

---

## 一、结论先行

1. `image_source_not_found` 不是"跨域读不到像素"，而是**更早一步的 URL 提取失败**——`parseSliderUrl()` 从 background/piece 元素上取不到图片地址。用户此前"跨域读不到像素"的理解，对应的是另一个错误码 `cross_origin_images`。
2. 即使 URL 提取成功，页内 `new Image()` + canvas 的三条路在易盾跨域图床场景下**必然全失败**（CORS / canvas taint / fetch CORS）。这是设计层缺口，不是参数问题。
3. **项目里已经有解法的一半**：`browser_captcha_capture` 用 CDP `Page.captureScreenshot` + `clip` 截取任意元素并回传 base64，完全绕开 CORS。但滑块 solve 在 `page.js` 里，完全没复用这个能力。
4. 推荐修复：让滑块 solve 支持"CDP 截图 base64 → data URL → 像素匹配"，把失败分支从直接 `unsupported` 改为截图兜底。改动集中在 2 个文件、约 60 行。

---

## 二、根因定位（精确到行）

### 2.1 `image_source_not_found` 的确切位置

`extension/page.js:3557-3561`：

```js
const backgroundUrl = parseSliderUrl(parts.background);
const pieceUrl = parseSliderUrl(parts.piece);
if (!backgroundUrl || !pieceUrl) {
  return { status: 'no_solution', found: true, reason: 'image_source_not_found' };
}
```

### 2.2 `parseSliderUrl` 只认两种形态

`extension/page.js:3414-3420`：

```js
const parseSliderUrl = el => {
  if (!el) return null;
  if (el.tagName === 'IMG') return el.currentSrc || el.src || el.getAttribute('src') || null;
  const bg = getComputedStyle(el).backgroundImage || '';
  const match = /url\((['"]?)(.*?)\1\)/.exec(bg);
  return match ? match[2] : null;
};
```

易盾新版 jigsaw 的常见形态，这个正则覆盖不到：

- 背景是 `canvas.yidun_canvas` → 走 `page.js:3553` 的 `canvas_background` 分支（另一个错误码）；
- piece 是带 `background-image` 的 `div`，但 CSS 用 `background:` 简写、`image-set()`、或 URL 含括号/空格 → 正则失配；
- piece 命中了 `.yidun_slider`（滑块手柄按钮，本身没有图）而不是真正的拼图块。

`SLIDER_PIECE_SELECTORS`（page.js:3408）里 `.yidun_slider` 排在靠前位置，`findFirstIn` 取第一个匹配 → **很可能取到手柄而非拼图块**，这是 `image_source_not_found` 在易盾上高概率出现的直接原因。

### 2.3 跨域读像素的三条路全断

`extension/page.js:3578-3592` 的 `loadPixels` 三级回退，全部在**页面上下文**执行：

| 回退 | 代码 | 易盾场景结果 |
|---|---|---|
| 1 | `new Image()` + `crossOrigin='anonymous'` | 图床无 `Access-Control-Allow-Origin` → `onerror` |
| 2 | `new Image()` 不带 CORS | 图片能 load，但 `ctx.getImageData()` 抛 `SecurityError`（canvas taint） |
| 3 | `fetch(url, {credentials:'include'})` | 跨域被 CORS 拦截 |

三条全失败 → `page.js:3599-3602` 返回 `cross_origin_images`。**这里没有第四条路。**

### 2.4 worker 已有现成武器但没接上

`extension/worker.js:1690-1748` 的 `browser_captcha_capture`：

```js
return await withTabDebugger(tab, async send => {
  const result = await send('Page.captureScreenshot', {
    format, clip, captureBeyondViewport: false
  });
  return { data: result.data, ... };  // base64 PNG
});
```

CDP 截图读的是浏览器合成结果，**不受 CORS 和 canvas taint 影响**。而且代码里已经处理了 hidden tab（第 1727 行 `warmFrames`）和 iframe（第 1698 行取 host iframe box）。

`worker.js:1538-1540` 却在 probe 缺 part 时直接返回 `unsupported`，`worker.js:1556-1560` 在 solve 返回 `unreadable`/`unsupported` 时也是直接返回——**两处都是"截图兜底"本该介入却没介入的位置**。

---

## 三、修复方案

### 方案 A（推荐，最小改动）：CDP 截图 → data URL → 复用现有匹配算法

**思路**：worker 用现成的 `Page.captureScreenshot` 截下背景与拼图块，转成 `data:image/png;base64,...` 传给 page 侧 solve；data URL 是同源的，不会被 canvas taint，可直接喂给现有的 correlation 算法。

#### 改动 1 — `page.js` `browser_slider_solve` 接受 data URL 参数

在 `page.js:3557` 附近：

```js
// 新增：worker 的 CDP 截图优先，data URL 不受跨域污染
const backgroundUrl = args.backgroundDataUrl || parseSliderUrl(parts.background);
const pieceUrl = args.pieceDataUrl || parseSliderUrl(parts.piece);
if (!backgroundUrl || !pieceUrl) {
  return { status: 'no_solution', found: true, reason: 'image_source_not_found',
    hint: 'pass backgroundDataUrl/pieceDataUrl from CDP capture' };
}
```

在 `page.js:3578` 的 `loadPixels` 开头插入 data URL 快路径：

```js
const loadPixels = async url => {
  if (/^data:image\//i.test(url)) {
    const img = await loadImage(url, false);
    return pixelsOf(img);          // data URL 同源，getImageData 不会 taint
  }
  // 以下保留原有三级回退
  ...
};
```

#### 改动 2 — `worker.js` `browser_slider_solve_verified` 增加截图兜底

在 `worker.js:1553` 拿到 `solved` 之后、失败分支之前插入：

```js
const CAPTURE_REASONS = new Set([
  'image_source_not_found','background_not_found','piece_not_found',
  'cross_origin_images','unreadable','canvas_background','image_read_failed'
]);

if (solved?.status !== 'solved' && CAPTURE_REASONS.has(solved?.reason)) {
  const bgBox = await page('browser_captcha_box', { selector: <probe 的 background selector> });
  const pcBox = await page('browser_captcha_box', { selector: <probe 的 piece selector> });
  if (bgBox?.status === 'success' && pcBox?.status === 'success') {
    const clipOf = box => ({
      x: Math.max(0, box.rect.x - 2), y: Math.max(0, box.rect.y - 2),
      width: box.rect.width + 4, height: box.rect.height + 4, scale: 3
    });
    const shots = await withTabDebugger(tab, async send => {
      const bg = await send('Page.captureScreenshot', { format: 'png', clip: clipOf(bgBox), captureBeyondViewport: false });
      const pc = await send('Page.captureScreenshot', { format: 'png', clip: clipOf(pcBox), captureBeyondViewport: false });
      return {
        backgroundDataUrl: `data:image/png;base64,${bg.data}`,
        pieceDataUrl: `data:image/png;base64,${pc.data}`
      };
    });
    solved = await page('browser_slider_solve', {
      ...frameArg, ...shots, startInsetPx: args.startInsetPx
    });
  }
}
```

> 注意：`probe` 返回的 `background`/`piece` 对象里已有 `selector`（见 `page.js:3493-3502`），直接取用即可；`describeSliderUrl` 是脱敏的、不能用来 fetch，但截图不需要 URL。

#### 改动 3 — 选择器精准化（减少 `image_source_not_found` 本身）

`page.js:3408` 的 `SLIDER_PIECE_SELECTORS` 把 `.yidun_slider` 提前，容易命中手柄。建议：

- 在 `sliderPartsOf`（page.js:3433）里，对 piece 的选择改为"**有 background-image 或有 image src 的优先**"：

```js
const pieceCandidates = [...root.querySelectorAll(SLIDER_PIECE_SELECTORS)]
  .filter(el => visible(el, true));
const piece = pieceCandidates.find(el => parseSliderUrl(el))   // 能取到图的优先
           || pieceCandidates[0] || null;
```

- 同理 background：`CANVAS` 元素单独标记 `canvasBackground: true`，让 worker 直接走截图路线，不要先返回 `unsupported`。

### 方案 B（备选，更稳但改动大）：worker 侧直接做像素匹配

把 `page.js:3609-3643` 的 correlation 算法抽成纯函数，worker 拿到 CDP 截图 base64 后用 `createImageBitmap` + `OffscreenCanvas` 在 service worker 里算偏移。优点是不依赖页面脚本注入；缺点是算法迁移与测试成本高。**建议先做方案 A，不够再上 B。**

### 方案 C（产品层，配合 A）：半自动模式

即使偏移算对，易盾仍可能因自动化特征拒绝。建议新增 `browser_slider_solve_verified` 的 `mode: 'assist'`：只返回 `start/end` 坐标与截图 base64，不派发拖动，由调用方（或用户）用真实鼠标完成。这样把"算偏移"和"过风控"解耦，成功率反而更高。

---

## 四、第二个坑：hidden tab 下拖动命中遮罩

`worker.js:1576-1604` 的默认拖动走 `browser_synthetic_swipe`（page.js 的合成事件，`trusted:false`）。用户实测：后台标签页 `visibilityState:hidden` 时，合成事件的坐标 hit-test 命中易盾的**全屏遮罩**而非滑块手柄。

`pointerMode:'cdp'`（worker.js:1576）虽能派发 `isTrusted:true` 事件，但 CDP `Input.dispatchMouseEvent` 同样做 hit-test，**也会命中遮罩**，且 hidden tab 下需要前台能力。

建议修复：

1. 拖动前用 `elementFromPoint(startX, startY)` 校验命中元素是否就是滑块手柄；
2. 若命中的是遮罩（如 `.yidun_mask`、全屏 fixed 层），在 **page 侧**直接对 `pieceSelector` 元素派发 pointer 事件（`browser_synthetic_swipe` 已传 `selector`，应确认它是否真按元素派发而非按坐标）；
3. 或临时给遮罩加 `style.pointerEvents='none'`，拖完恢复——但这是改页面样式，需在 `sideEffects` 里如实记录。

---

## 五、优先级与验证

| 优先级 | 改动 | 验证方法 |
|---|---|---|
| P0 | 方案 A 改动 1+2（CDP 截图兜底） | 用易盾滑块页面复现：solve 应返回 `solved` 而非 `image_source_not_found`/`cross_origin_images` |
| P0 | 方案 A 改动 3（选择器精准化） | probe 返回的 piece selector 应指向有图的元素，不是手柄 |
| P1 | 第四节拖动 hit-test 校验 | hidden tab 下拖动应命中手柄，不命中遮罩 |
| P2 | 方案 C 半自动模式 | `mode:'assist'` 返回坐标+截图，不派发拖动 |

回归测试：`test/slider-verification.test.js` 应补充"mock CDP 截图 data URL → solve 成功"的用例，以及"selector 命中手柄时自动改选带图元素"的用例。

---

## 六、诚实的边界

- 算对偏移 ≠ 一定过验证。易盾有环境与行为风控（`navigator.webdriver`、事件轨迹、请求签名），自动化特征明显时仍会拒绝。
- 因此**方案 C 的半自动模式可能比全自动更实用**：工具负责"看图算偏移"这件机器擅长的事，用户负责"真实拖一下"这件过风控需要的事。
- 扫码 / 短信验证不应也不能自动化，保持"移交用户 + 网络证据确认"的现状即可。
