// 0.56.0 humanize contract. The page side is serialised into the document, so
// these run the real pageOperation inside a vm with a minimal but faithful DOM.
//
// What is pinned here is the honest shape of the option, not a promise about
// any site's risk engine:
//   - a visible document gets character-sized writes and eased scroll steps;
//   - a hidden document falls back to the one-shot path and SAYS SO, because
//     setTimeout is throttled there and a sleep-based loop would hang;
//   - a short scroll has nothing to ease and is reported as skipped.
//
// Refs come from a real browser_login_state call, the same way
// test/secret-fill.test.js does, so the fill runs through the actual ref gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { pageOperation } from '../extension/page.js';

const HREF = 'https://fixture.test/form';

function build({ visibility = 'visible' } = {}) {
  const Input = class HTMLInputElement {};
  const TextArea = class HTMLTextAreaElement {};
  for (const ctor of [Input, TextArea]) {
    Object.defineProperty(ctor.prototype, 'value', {
      configurable: true,
      get() { return this._value ?? ''; },
      set(next) { this._value = String(next); }
    });
  }
  const node = Object.create(Input.prototype);
  Object.assign(node, {
    tagName: 'INPUT', id: 'user', type: 'text', name: 'user',
    disabled: false, readOnly: false, isConnected: true, labels: [],
    placeholder: 'Username', innerText: '', textContent: '', parentElement: null,
    _value: '', events: [],
    getAttribute: name => (name === 'type' ? 'text' : name === 'id' ? 'user' : name === 'name' ? 'user' : null),
    matches: selector => String(selector).split(',').some(part => {
      const s = part.trim();
      if (s === 'input[type=password]') return false;
      if (s === 'input[type=hidden]') return false;
      if (s === 'input[type=file]') return false;
      if (s === 'input') return true;
      return false;
    }),
    closest: () => null,
    contains: () => true,
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 200, height: 30 }),
    focus: () => {},
    scrollIntoView: () => {},
    dispatchEvent(event) { this.events.push(event); return true; },
    ownerDocument: { getElementById: () => null }
  });

  const scrollCalls = [];
  const fakeWindow = {
    scrollY: 0, scrollX: 0,
    scrollBy({ top }) { scrollCalls.push(top); this.scrollY += top; }
  };
  const document = {
    title: 'fixture',
    get visibilityState() { return visibility; },
    hasFocus: () => visibility === 'visible',
    querySelectorAll: () => [node],
    querySelector: sel => (sel === 'div.piece' ? node : null),
    getElementById: () => null,
    createTreeWalker: () => ({ nextNode: () => null }),
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: [] }) }) }),
    elementFromPoint: () => node,
    addEventListener() {}, removeEventListener() {},
    body: null, documentElement: null
  };
  class FakeEvent {
    constructor(type, init) { this.type = type; Object.assign(this, init ?? {}); }
  }
  const context = vm.createContext({
    location: { protocol: 'https:', origin: 'https://fixture.test', href: HREF },
    innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0,
    window: fakeWindow, document, crypto: { randomUUID }, Map, Set, Date, Math, JSON, console,
    setTimeout, clearTimeout, performance: { now: () => 0 },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', contentVisibility: 'visible', opacity: '1', position: 'static', zIndex: 'auto', backgroundImage: 'none' }),
    InputEvent: FakeEvent, Event: FakeEvent, MouseEvent: FakeEvent,
    MutationObserver: class MutationObserver { observe() {} disconnect() {} takeRecords() { return []; } },
    HTMLInputElement: Input, HTMLTextAreaElement: TextArea, HTMLSelectElement: class HTMLSelectElement {},
    HTMLButtonElement: class HTMLButtonElement {}, HTMLAnchorElement: class HTMLAnchorElement {}
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run, node, scrollCalls, fakeWindow };
}

async function fieldRef(run) {
  const state = await run('browser_login_state', {}, [], true);
  assert.ok(state.usernameFields?.length, `expected a text field, got ${JSON.stringify(state)}`);
  return state.usernameFields[0].ref;
}

test('humanize writes a visible field in character-sized steps', async () => {
  const { run, node } = build({ visibility: 'visible' });
  const ref = await fieldRef(run);
  const result = await run('browser_fill', { ref, text: 'hello', humanize: true }, [], true);
  assert.equal(result.filled, true, JSON.stringify(result));
  assert.equal(result.humanize, true);
  assert.equal(result.humanizeSteps, 5);
  assert.equal(result.persisted, true);
  assert.equal(node.value, 'hello');
  assert.equal(node.events.filter(event => event.type === 'input').length, 5, 'one input event per character');
  assert.equal(node.events.filter(event => event.type === 'change').length, 1);
});

test('humanize degrades on a hidden document and says why', async () => {
  const { run, node } = build({ visibility: 'hidden' });
  const ref = await fieldRef(run);
  const result = await run('browser_fill', { ref, text: 'hello', humanize: true }, [], true);
  assert.equal(result.humanize, false);
  assert.equal(result.humanizeSkipped, 'hidden_document');
  assert.equal(node.value, 'hello');
  assert.equal(node.events.filter(event => event.type === 'input').length, 1, 'one-shot write is the hidden-tab path');
});

test('humanize is off unless the caller asks for it', async () => {
  const { run, node } = build({ visibility: 'visible' });
  const ref = await fieldRef(run);
  const result = await run('browser_fill', { ref, text: 'hello' }, [], true);
  assert.equal(result.humanize, false);
  assert.equal(result.humanizeSkipped, undefined);
  assert.equal(node.events.filter(event => event.type === 'input').length, 1);
});

test('humanize scrolls in eased steps and lands on the exact offset', async () => {
  const { run, scrollCalls, fakeWindow } = build({ visibility: 'visible' });
  const result = await run('browser_scroll', { deltaY: 600, humanize: true }, [], true);
  assert.equal(result.humanize, true);
  assert.ok(result.humanizeSteps >= 3, JSON.stringify(result));
  assert.ok(scrollCalls.length > 1, 'a wheel gesture is more than one jump');
  assert.equal(fakeWindow.scrollY, 600, 'the final offset must be exact');
  assert.equal(result.scrollY, 600);
});

test('humanize scroll degrades on a hidden document and for a tiny delta', async () => {
  const hidden = build({ visibility: 'hidden' });
  const hiddenResult = await hidden.run('browser_scroll', { deltaY: 600, humanize: true }, [], true);
  assert.equal(hiddenResult.humanize, false);
  assert.equal(hiddenResult.humanizeSkipped, 'hidden_document');
  assert.equal(hidden.scrollCalls.length, 1);

  const tiny = build({ visibility: 'visible' });
  const tinyResult = await tiny.run('browser_scroll', { deltaY: 20, humanize: true }, [], true);
  assert.equal(tinyResult.humanize, false);
  assert.equal(tinyResult.humanizeSkipped, 'delta_too_small');
});

test('humanize drag keeps the exact endpoint while pacing the gesture', async () => {
  const { run, node } = build({ visibility: 'visible' });
  node.getBoundingClientRect = () => ({ left: 100, top: 100, width: 40, height: 40 });
  const result = await run('browser_synthetic_swipe', {
    x: 120, y: 120, endX: 260, endY: 120, steps: 8, selector: 'div.piece', humanize: true
  }, [], true);
  assert.equal(result.dispatched, true, JSON.stringify(result));
  assert.equal(result.humanized, true);
  assert.equal(result.synchronous, false);
  assert.equal(result.end.x, 260, 'the endpoint must not drift');
  const moves = node.events.filter(event => event.type === 'mousemove');
  assert.ok(moves.length >= 16, `expected a paced gesture, got ${moves.length} moves`);
  assert.equal(moves[moves.length - 1].clientX, 260);
});

// The page half is covered above; this pins the worker wiring so the option
// cannot be silently dropped between the tool call and the page operation.
test('the worker forwards humanize to every gesture path', async () => {
  const { readFileSync } = await import('node:fs');
  const worker = readFileSync(new URL('../extension/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /action: 'drag', steps: dragSteps, humanize: args\.humanize === true/);
  assert.match(worker, /steps: dragSteps,\s*humanize: args\.humanize === true,\s*selector: solved\.pieceSelector/);
  assert.match(worker, /browser_synthetic_swipe', \{ \.\.\.point, steps: args\.steps, humanize: args\.humanize === true \}/);
  assert.match(worker, /steps: args\.steps,\s*humanize: args\.humanize === true,\s*beforeMove:/);
  const cdp = readFileSync(new URL('../extension/cdp.js', import.meta.url), 'utf8');
  assert.match(cdp, /const eased = t => \(humanize \?/);
  assert.match(cdp, /const dwell = async \(base, spread\) =>/);
});
