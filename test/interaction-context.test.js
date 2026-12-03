// 0.57.0 contract: the bridge must expose the user browser's real observable
// signals and must never block the calling agent on its own boundaries.
// These run the actual injected pageOperation inside a vm, so the snapshot is
// produced by the same code Chrome executes rather than by a test double.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pageOperation } from '../extension/page.js';
import { TOOLS, validateCall } from '../src/tools.js';
import { TOOL_GROUPS } from '../src/tool-index.js';

const HREF = 'https://fixture.test/checkout';
const worker = readFileSync(new URL('../extension/worker.js', import.meta.url), 'utf8');

function build({ visibility = 'visible', webdriver = true } = {}) {
  const input = {
    tagName: 'INPUT', type: 'text', value: 'abcd', isContentEditable: false,
    getAttribute: name => (name === 'type' ? 'text' : null),
    matches: () => false, closest: () => null
  };
  const document = {
    title: 'checkout', visibilityState: visibility, readyState: 'complete', characterSet: 'UTF-8',
    hasFocus: () => visibility === 'visible',
    documentElement: { lang: 'zh-CN' },
    activeElement: input,
    querySelectorAll: () => []
  };
  const navigator = {
    userAgent: 'FixtureAgent/1.0', vendor: 'Fixture Vendor', platform: 'FixturePlatform',
    language: 'zh-CN', languages: ['zh-CN', 'en'],
    hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0,
    webdriver,
    userAgentData: { brands: [{ brand: 'Fixture', version: '1' }], mobile: false, platform: 'FixturePlatform' },
    connection: { effectiveType: '4g', downlink: 10, rtt: 50, saveData: false }
  };
  const context = vm.createContext({
    location: { protocol: 'https:', origin: 'https://fixture.test', href: HREF },
    document, navigator, crypto: { randomUUID },
    screen: {
      width: 1920, height: 1080, availWidth: 1920, availHeight: 1040,
      colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0 }
    },
    visualViewport: { width: 1200, height: 800, offsetLeft: 0, offsetTop: 0, pageScale: 1, scale: 1 },
    innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0, devicePixelRatio: 1,
    matchMedia: query => ({ matches: /prefers-color-scheme: dark/.test(query) }),
    Intl, Date, Map, Set, JSON, Math, console, performance: { now: () => 0 },
    setTimeout, clearTimeout,
    frames: [{ location: { get href() { throw new Error('cross-origin'); }, origin: 'https://other.test' } }],
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', contentVisibility: 'visible', opacity: '1' })
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run };
}

test('interaction context returns real observable signals without fabricating identity', async () => {
  const { run } = build();
  const result = await run('browser_interaction_context', { tabId: 7 }, [], true);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(result.tabId, 7);
  assert.equal(result.authenticity.fabricated, false);
  assert.equal(result.authenticity.modifiedByBridge, false);
  assert.match(result.authenticity.caveat, /not proof of physical hardware identity/);
  assert.equal(result.signals.navigator.userAgent, 'FixtureAgent/1.0');
  assert.equal(result.signals.navigator.webdriver, true);
  assert.equal(result.signals.navigator.userAgentData.brands[0].brand, 'Fixture');
  assert.equal(result.signals.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(result.signals.connection.effectiveType, '4g');
  assert.equal(result.signals.screen.width, 1920);
  assert.equal(result.signals.activeElement.valueLength, 4);
  assert.equal(Object.hasOwn(result.signals.activeElement, 'value'), false, 'focused value is never leaked');
  assert.ok(result.notes.some(note => /navigator\.webdriver=true/.test(note)));
});

test('interaction context is non-blocking and reports hidden documents honestly', async () => {
  const { run } = build({ visibility: 'hidden', webdriver: false });
  const result = await run('browser_interaction_context', { tabId: 9 }, [], true);
  assert.equal(result.signals.document.visibilityState, 'hidden');
  assert.equal(result.signals.document.hasFocus, false);
  assert.ok(result.notes.some(note => /Document is hidden/.test(note)));
  assert.ok(!result.notes.some(note => /webdriver=true/.test(note)));
  assert.equal(result.handoff.blocking, false);
  assert.equal(result.handoff.decisionOwner, 'calling agent');
  assert.equal(result.handoff.nextTool, 'browser_observe');
});

test('frame inventory marks cross-origin frames inaccessible instead of guessing', async () => {
  const { run } = build();
  const result = await run('browser_interaction_context', { tabId: 11, includeFrames: true }, [], true);
  assert.equal(result.signals.frames.length, 1);
  assert.equal(result.signals.frames[0].accessible, false);
  assert.equal(result.signals.frames[0].url, null);
});

test('the new tool is registered, indexed, read-only and wired in the worker', () => {
  const tool = TOOLS.find(entry => entry.name === 'browser_interaction_context');
  assert.ok(tool, 'browser_interaction_context missing from the tool catalogue');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required, ['tabId']);
  assert.doesNotThrow(() => validateCall('browser_interaction_context', { tabId: 1 }));
  assert.doesNotThrow(() => validateCall('browser_interaction_context', { tabId: 1, includeFrames: true }));
  assert.throws(() => validateCall('browser_interaction_context', {}), /Missing argument: tabId/);
  assert.ok(TOOL_GROUPS.find(group => group.id === 'read').tools.includes('browser_interaction_context'));
  assert.match(worker, /if \(name === 'browser_interaction_context'\)/);
  assert.match(worker, /page\('browser_interaction_context', \{\s*tabId: args\.tabId,/);
});

test('worker handoff objects are structured, non-blocking and decision-delegating', () => {
  assert.match(worker, /const agentHandoff = \(nextTool, argsForTool, rationale, evidence = null\)/);
  assert.match(worker, /blocking: false,\s*decisionOwner: 'calling agent'/);
  assert.match(worker, /nextTools: Array\.isArray\(nextTool\)/);
  const assistAt = worker.indexOf("if (args.mode === 'assist')");
  const dragAt = worker.indexOf('const dragSteps =');
  const assistBody = worker.slice(assistAt, dragAt);
  assert.match(assistBody, /handoff: agentHandoff\(/);
  assert.match(assistBody, /Nothing was dragged/);
  assert.match(assistBody, /start: solved\.start, end: solved\.end/);
});
