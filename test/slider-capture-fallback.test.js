// 0.55.0 regression: yidun-style slider diagnosis.
//
// Three defects are pinned here, all reachable only through the serialised
// pageOperation:
//   1. the piece selector also matches the drag handle (`.yidun_slider`), which
//      carries no image and produced `image_source_not_found`;
//   2. a hosted image cannot be read as pixels in the page (CORS / canvas
//      taint), so the worker needs a CDP-capture data URL path;
//   3. a hidden tab's start coordinate can resolve to a full-screen mask, so the
//      swipe must dispatch to the element and report what the coordinate hit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { pageOperation } from '../extension/page.js';

const BG = { w: 120, h: 60, kind: 'bg', offset: 0 };
const PC = { w: 30, h: 60, kind: 'pc', offset: 40 };
const luma = (x, y) => (x * 37 + y * 91) % 251;
const specOf = url => (/PC$/.test(url) ? PC : BG);
const pixelsFor = spec => {
  const data = new Uint8ClampedArray(spec.w * spec.h * 4);
  for (let y = 0; y < spec.h; y++) {
    for (let x = 0; x < spec.w; x++) {
      const value = spec.kind === 'bg' ? luma(x, y) : luma(x + spec.offset, y);
      const i = (y * spec.w + x) * 4;
      data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255;
    }
  }
  return data;
};

function makeEl({ tag = 'DIV', cls = '', rect = { left: 10, top: 10, width: 100, height: 40 }, src = '', bg = '', piece = false, background = false, id = '' } = {}) {
  const el = {
    tagName: tag, className: cls, id, parentElement: null, children: [],
    _piece: piece, _background: background, _src: src, _bg: bg, _dispatched: [],
    getAttribute: name => (name === 'src' ? src || null : null),
    hasAttribute: () => false,
    matches: () => false,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getClientRects: () => (rect.width > 0 && rect.height > 0 ? [{}] : []),
    getBoundingClientRect: () => rect,
    scrollIntoView() {},
    contains: node => node === el,
    dispatchEvent(event) { this._dispatched.push(event); return true; }
  };
  return el;
}

function build({ handleFirst = true, pieceHasImage = true, backgroundIsCanvas = false, startPoint = null } = {}) {
  const root = makeEl({ cls: 'yidun_modal', rect: { left: 0, top: 0, width: 400, height: 300 }, background: false });
  const handle = makeEl({ cls: 'yidun_slider', rect: { left: 20, top: 200, width: 40, height: 40 }, piece: true });
  const piece = makeEl({
    tag: 'IMG', cls: 'puzzle-piece', rect: { left: 60, top: 40, width: 30, height: 60 }, piece: true,
    src: pieceHasImage ? 'https://cdn.example.test/piece.png' : ''
  });
  const background = makeEl({
    tag: backgroundIsCanvas ? 'CANVAS' : 'IMG', cls: backgroundIsCanvas ? 'yidun_canvas' : 'verify-img-panel',
    rect: { left: 60, top: 40, width: 120, height: 60 }, background: true,
    src: backgroundIsCanvas ? '' : 'https://cdn.example.test/bg.png'
  });
  const children = handleFirst ? [handle, piece, background] : [piece, handle, background];
  root.children = children;
  root.querySelectorAll = sel => {
    if (/verify-wrap|yidun_modal|yidun_jigsaw/.test(sel) && !/img/.test(sel)) return [root];
    if (/puzzle-piece|slider-btn|move-block|yidun_slider|yidun-handler/.test(sel)) return children.filter(c => c._piece);
    if (/verify-img|verify-bg|yidun/.test(sel)) return children.filter(c => c._background);
    return [];
  };
  root.querySelector = sel => root.querySelectorAll(sel)[0] ?? null;

  const mask = makeEl({ tag: 'DIV', cls: 'yidun_mask', rect: { left: 0, top: 0, width: 400, height: 300 } });
  const document = {
    querySelector: sel => root.querySelector(sel),
    querySelectorAll: sel => root.querySelectorAll(sel),
    getElementById: () => null,
    createElement: tag => {
      if (tag !== 'canvas') return makeEl({});
      const canvas = {
        width: 0, height: 0, _img: null,
        getContext() {
          const self = this;
          return {
            drawImage(img) { self._img = img; },
            getImageData() {
              const spec = self._img?._spec ?? BG;
              return { data: pixelsFor(spec) };
            }
          };
        }
      };
      return canvas;
    },
    elementFromPoint: () => (startPoint === 'mask' ? mask : piece),
    addEventListener() {}, removeEventListener() {},
    get visibilityState() { return 'hidden'; },
    hasFocus: () => false,
    body: {}, documentElement: {}
  };
  class FakeImage {
    constructor() { this.naturalWidth = 0; this.naturalHeight = 0; this.onload = null; this.onerror = null; }
    set src(value) {
      this._src = value;
      const spec = specOf(value);
      this._spec = spec; this.naturalWidth = spec.w; this.naturalHeight = spec.h;
      if (/^https?:/i.test(value)) { setTimeout(() => this.onerror?.(new Error('cors')), 0); return; }
      setTimeout(() => this.onload?.(), 0);
    }
    get src() { return this._src; }
  }
  class FakeMouseEvent {
    constructor(type, init) { Object.assign(this, init); this.type = type; }
  }
  const context = vm.createContext({
    location: { href: 'https://jobs.example.test/apply', protocol: 'https:', origin: 'https://jobs.example.test' },
    innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0,
    document, crypto: { randomUUID }, Map, Set, Date, Math, JSON,
    Image: FakeImage, MouseEvent: FakeMouseEvent,
    getComputedStyle: el => ({ visibility: 'visible', display: 'block', opacity: '1', backgroundImage: el?._bg ? `url("${el._bg}")` : 'none' }),
    setTimeout, clearTimeout, fetch: async () => { throw new Error('network disabled in fixture'); }
  });
  context.window = context;
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run, root, handle, piece, background, mask, children };
}

test('probe prefers the element that actually carries an image over the drag handle', async () => {
  const { run, handle, piece } = build({ handleFirst: true });
  const probe = await run('browser_slider_probe', {}, [], true);
  assert.equal(probe.status, 'success', JSON.stringify(probe));
  assert.equal(probe.piece.hasImage, true, 'the piece must be the image element, not the handle');
  assert.equal(probe.piece.selector, 'img.puzzle-piece');
  assert.notEqual(probe.piece.selector, 'div.yidun_slider');
  assert.equal(handle._dispatched.length, 0);
  assert.equal(piece._dispatched.length, 0);
});

test('a data URL from a CDP capture solves without any network read', async () => {
  const { run } = build({ handleFirst: false });
  const solved = await run('browser_slider_solve', {
    backgroundDataUrl: 'data:image/png;base64,BG',
    pieceDataUrl: 'data:image/png;base64,PC'
  }, [], true);
  assert.equal(solved.status, 'solved', JSON.stringify(solved));
  assert.equal(solved.delta.offsetNaturalPx, PC.offset);
  assert.ok(solved.correlation > 0.99, `expected a near-perfect correlation, got ${solved.correlation}`);
  assert.equal(solved.confidence, 'high');
  assert.ok(solved.start && solved.end && solved.end.x > solved.start.x);
});

test('cross-origin images report which side a capture must supply', async () => {
  const { run } = build({ handleFirst: false });
  const solved = await run('browser_slider_solve', {}, [], true);
  assert.equal(solved.status, 'unreadable', JSON.stringify(solved));
  assert.equal(solved.reason, 'cross_origin_images');
  assert.equal(solved.capture.background, true);
  assert.equal(solved.capture.piece, true);
  assert.equal(solved.capture.pieceHasImage, true);
});

test('a piece element with no image is reported as a control, never captured', async () => {
  const { run } = build({ handleFirst: true, pieceHasImage: false });
  const solved = await run('browser_slider_solve', {}, [], true);
  assert.equal(solved.status, 'no_solution', JSON.stringify(solved));
  assert.equal(solved.reason, 'image_source_not_found');
  assert.equal(solved.capture.piece, true);
  assert.equal(solved.capture.pieceHasImage, false);
  assert.match(solved.pieceHint || '', /drag handle/);
});

test('a canvas background asks for a background capture instead of giving up', async () => {
  const { run } = build({ handleFirst: false, backgroundIsCanvas: true });
  const solved = await run('browser_slider_solve', {}, [], true);
  assert.equal(solved.status, 'unsupported', JSON.stringify(solved));
  assert.equal(solved.reason, 'canvas_background');
  assert.equal(solved.capture.background, true);
});

test('a start point covered by a mask snaps to the element and reports the hit', async () => {
  const { run, piece } = build({ handleFirst: false, startPoint: 'mask' });
  const result = await run('browser_synthetic_swipe', {
    x: 0, y: 0, endX: 100, endY: 0, steps: 4, selector: 'img.puzzle-piece'
  }, [], true);
  assert.equal(result.dispatched, true, JSON.stringify(result));
  assert.equal(result.snapped, true);
  assert.equal(result.startInsideTarget, false);
  assert.equal(result.start.x, 75, 'start must snap to the piece centre (60 + 30/2)');
  assert.equal(result.start.y, 70, 'start must snap to the piece centre (40 + 60/2)');
  assert.equal(result.deltaPx, 100, 'the requested distance must be preserved');
  assert.equal(result.covered, true);
  assert.equal(result.coveredBy, 'div.yidun_mask');
  assert.ok(result.sideEffects.includes('events_dispatched_to_target_element_although_start_point_is_covered'));
  assert.ok(piece._dispatched.length > 0, 'events must go to the element, not the mask');
});
