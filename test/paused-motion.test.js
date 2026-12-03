// 0.57.2 regression: a dialog frozen in its entrance animation used to read as
// `overlaySettling` ("wait 300-500ms and read again") even in a hidden document,
// where rAF never fires and waiting cannot finish the animation. The same freeze
// makes a click land on the dialog's own wrapper; the covered reply told the
// caller to act on the wrapper, which is not clickable either. Both replies now
// carry the paused-motion evidence and one working remediation (strip the frozen
// motion classes through browser_eval_verified, then re-read).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { pageOperation } from '../extension/page.js';
import { nextStepFor } from '../src/next-step.js';

const URL_UNDER_TEST = 'https://fixture.test/dialog';
const ACTION_SELECTOR = 'a[href],button,input,textarea,select,[role=button],[role=link],[role=option],[role=menuitem],[role=radio],[role=checkbox],[contenteditable=true]';
const OVERLAY_SELECTOR_PREFIX = '[aria-modal="true"]';
const NOTICE_SELECTOR_PREFIX = '[role=alert]';
const DIALOG_OF = '[aria-modal="true"],dialog,[role=dialog],[role=alertdialog],.ant-modal,.el-dialog,.ant-drawer';

function classTokens(node) {
  return typeof node.className === 'string' ? node.className.trim().split(/\s+/).filter(Boolean) : [];
}

function matchesFor(node, selector) {
  return String(selector).split(',').some(part => {
    const sel = part.trim();
    if (!sel) return false;
    if (sel.startsWith('.')) return classTokens(node).includes(sel.slice(1));
    if (sel === '[aria-modal="true"]') return node.getAttribute('aria-modal') === 'true';
    if (sel === '[role=dialog]') return node.getAttribute('role') === 'dialog';
    if (sel === '[role=alertdialog]') return node.getAttribute('role') === 'alertdialog';
    if (sel === 'label') return node.tagName === 'LABEL';
    const tag = sel.match(/^([a-z]+)(\[|\b)/i);
    if (tag) return node.tagName === tag[1].toUpperCase();
    return false;
  });
}

function nodeFactory(styles) {
  return function make(tagName, className, parent = null, style = {}) {
    const node = {
      tagName, className, id: '', parentElement: parent, isConnected: true,
      innerText: '', textContent: '',
      children: [],
      getAttribute: () => null,
      hasAttribute: () => false,
      matches: selector => matchesFor(node, selector),
      closest(selector) {
        for (let current = node; current; current = current.parentElement) {
          if (matchesFor(current, selector)) return current;
        }
        return null;
      },
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      querySelectorAll: () => [],
      contains(other) {
        for (let current = other; current; current = current.parentElement) if (current === node) return true;
        return false;
      },
      scrollIntoView() {},
      dispatchEvent() { return true; },
      click() {}
    };
    styles.set(node, {
      display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto',
      zIndex: '0', contentVisibility: 'visible', ...style
    });
    if (parent) parent.children.push(node);
    return node;
  };
}

function buildDialog(visibilityState, { frozenContentOpacity = null, hiddenContent = false } = {}) {
  const frozen = frozenContentOpacity !== null;
  const styles = new WeakMap();
  const make = nodeFactory(styles);
  const wrap = make('DIV', 'ant-modal-wrap');
  const modal = make('DIV', 'ant-modal', wrap);
  const content = make('DIV', frozen ? 'ant-modal-content ant-zoom-appear' : 'ant-modal-content', modal,
    hiddenContent ? { display: 'none' } : frozen ? { opacity: frozenContentOpacity, pointerEvents: 'none' } : {});
  const button = make('BUTTON', 'ant-btn', content, { pointerEvents: frozen ? 'none' : 'auto' });
  button.innerText = 'Confirm';
  button.textContent = 'Confirm';
  wrap.querySelectorAll = selector => {
    if (selector === '*') return [modal, content, button];
    if (selector === ACTION_SELECTOR) return [button];
    return [];
  };
  modal.querySelectorAll = selector => (selector === '*' ? [content, button] : []);
  content.querySelectorAll = selector => (selector === '*' ? [button] : []);

  const document = {
    body: { innerText: '' }, documentElement: { childElementCount: 0 },
    readyState: 'complete',
    get visibilityState() { return visibilityState; },
    querySelector: () => null,
    querySelectorAll: selector => {
      if (String(selector).startsWith(OVERLAY_SELECTOR_PREFIX)) return [wrap];
      if (String(selector).startsWith(NOTICE_SELECTOR_PREFIX)) return [];
      if (String(selector).startsWith('iframe')) return [];
      if (selector === ACTION_SELECTOR) return [button];
      return [];
    },
    createTreeWalker: () => ({ nextNode: () => null }),
    elementFromPoint: () => wrap,
    addEventListener() {}, removeEventListener() {}
  };
  const location = { href: URL_UNDER_TEST, protocol: 'https:', origin: 'https://fixture.test' };
  const context = vm.createContext({
    location, innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0,
    document, crypto: { randomUUID }, Map, Set, Date, Math, JSON,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    HTMLInputElement: class {}, HTMLAnchorElement: class {}, HTMLButtonElement: class {},
    HTMLTextAreaElement: class {}, HTMLSelectElement: class {},
    Event: class Event { constructor(type) { this.type = type; } },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    getComputedStyle: node => styles.get(node) ?? { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto', zIndex: '0' },
    performance: { now: () => 0 }, setTimeout, clearTimeout
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run, context, wrap, modal, content, button, document };
}

test('a hidden document reports a frozen dialog as pausedMotion, not "wait and read again"', async () => {
  const { run } = buildDialog('hidden', { frozenContentOpacity: '0' });
  const result = await run('browser_read', { scope: 'overlay', maxElements: 10, maxChars: 200 }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.ok(result.overlaySettling, JSON.stringify(result));
  assert.equal(result.overlaySettling.pausedMotion, true, JSON.stringify(result.overlaySettling));
  assert.equal(result.overlaySettling.animationInProgress, false, JSON.stringify(result.overlaySettling));
  assert.ok(result.overlaySettling.evidence.motionClasses.some(entry => entry.includes('ant-zoom-appear')), JSON.stringify(result.overlaySettling.evidence));
  assert.match(result.overlaySettling.note, /browser_eval_verified/);
  assert.match(result.overlaySettling.note, /rAF never fires/);
  assert.doesNotMatch(result.overlaySettling.note, /Wait 300-500ms/);
});

test('a visible document keeps the wait advice while the animation is in flight', async () => {
  const { run } = buildDialog('visible', { frozenContentOpacity: '0' });
  const result = await run('browser_read', { scope: 'overlay', maxElements: 10, maxChars: 200 }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.ok(result.overlaySettling, JSON.stringify(result));
  assert.equal(result.overlaySettling.pausedMotion, false, JSON.stringify(result.overlaySettling));
  assert.equal(result.overlaySettling.animationInProgress, true, JSON.stringify(result.overlaySettling));
  assert.match(result.overlaySettling.note, /Wait 300-500ms/);
});

test('an unfrozen empty dialog keeps the original settling note', async () => {
  const { run } = buildDialog('hidden', { hiddenContent: true });
  const result = await run('browser_read', { scope: 'overlay', maxElements: 10, maxChars: 200 }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.ok(result.overlaySettling, JSON.stringify(result));
  assert.equal(result.overlaySettling.pausedMotion, undefined, JSON.stringify(result.overlaySettling));
  assert.match(result.overlaySettling.note, /not evidence that the dialog is empty/);
});

test('a click covered by the dialog\'s own frozen wrap reports pausedAnimation with the eval recipe', async () => {
  // The wrap owns the point while the content still carries its motion class
  // with pointer-events:none - the shape the field report measured.
  const { run, context, button } = buildDialog('hidden', { frozenContentOpacity: '1' });
  const snapshot = 'seed';
  const state = {
    snapshot, url: URL_UNDER_TEST,
    refs: new Map([['seed:1', { el: button, fingerprint: JSON.stringify(['BUTTON', null, 'Confirm', null, null]) }]])
  };
  context.__aiBrowserBridgeSnapshots = new Map([[snapshot, state]]);
  context.__aiBrowserBridge = state;
  const result = await run('browser_click', { ref: 'seed:1' }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.status, 'covered', JSON.stringify(result));
  assert.equal(result.reason, 'element_covered');
  assert.equal(result.dispatched, false);
  assert.equal(result.targetInsideCoverDialog, true, JSON.stringify(result));
  assert.ok(result.pausedAnimation, JSON.stringify(result));
  assert.equal(result.pausedAnimation.visibilityState, 'hidden');
  assert.ok(result.pausedAnimation.evidence.motionClasses.some(entry => entry.includes('ant-zoom-appear')), JSON.stringify(result.pausedAnimation.evidence));
  assert.match(result.suggestedAction, /browser_eval_verified/);
  assert.match(result.suggestedAction, /frozen mid-entrance-animation/);
});

test('without frozen motion the covered reply keeps the ordinary same-dialog advice', async () => {
  const fixture = buildDialog('visible');
  const { run, context, button, document } = fixture;
  // Nothing covers in this fixture unless elementFromPoint says so; point it at
  // the wrap to reproduce the same-dialog refusal without motion evidence.
  document.elementFromPoint = () => document.querySelectorAll(OVERLAY_SELECTOR_PREFIX)[0];
  const snapshot = 'seed';
  const state = {
    snapshot, url: URL_UNDER_TEST,
    refs: new Map([['seed:1', { el: button, fingerprint: JSON.stringify(['BUTTON', null, 'Confirm', null, null]) }]])
  };
  context.__aiBrowserBridgeSnapshots = new Map([[snapshot, state]]);
  context.__aiBrowserBridge = state;
  const result = await run('browser_click', { ref: 'seed:1' }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.status, 'covered', JSON.stringify(result));
  assert.equal(result.pausedAnimation, undefined, JSON.stringify(result));
  assert.match(result.suggestedAction, /Do NOT press Escape: it closes this dialog/);
});

test('the service next step follows pausedMotion to the unstick expression, not to a wait', () => {
  const paused = nextStepFor('browser_read', { tabId: 7 }, { overlaySettling: { selector: '.ant-modal', pausedMotion: true } });
  assert.equal(paused.rule, 'overlay_settling');
  assert.equal(paused.kind, 'diagnose');
  assert.equal(paused.tool, 'browser_eval_verified');
  assert.equal(paused.arguments.tabId, 7);
  assert.deepEqual(paused.arguments.expect, { anyChange: true });
  assert.match(paused.arguments.expression, /appear\|enter\|leave/);

  const settling = nextStepFor('browser_read', { tabId: 7 }, { overlaySettling: { selector: '.ant-modal' } });
  assert.equal(settling.rule, 'overlay_settling');
  assert.equal(settling.kind, 'wait');
  assert.equal(settling.tool, 'browser_wait');
});

test('a covered click with paused animation next-steps to eval, without it to the dialog read', () => {
  const frozen = nextStepFor('browser_click', { tabId: 7, ref: 'a:1' }, {
    status: 'covered', reason: 'element_covered', targetInsideCoverDialog: true,
    pausedAnimation: { visibilityState: 'hidden', evidence: { motionClasses: ['.ant-zoom-appear'] } }
  });
  assert.equal(frozen.rule, 'element_covered');
  assert.equal(frozen.tool, 'browser_eval_verified');
  assert.match(frozen.arguments.expression, /appear\|enter\|leave/);

  const plain = nextStepFor('browser_click', { tabId: 7, ref: 'a:1' }, {
    status: 'covered', reason: 'element_covered', targetInsideCoverDialog: true
  });
  assert.equal(plain.tool, 'browser_read');
  assert.equal(plain.arguments.scope, 'overlay');
});
