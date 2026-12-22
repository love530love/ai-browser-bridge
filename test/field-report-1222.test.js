// CNIPA 2026-12-22 (wcjs.sbj.cnipa.gov.cn/list) field report: screenshot
// savePath tied to uploadRoots, first capture after reload/goPage showing
// loading placeholders, no full-page/clip capture, verified eval reloads
// reported as uncertain, manual commandId-only ledger lookups, and page-side
// readiness polling. Every test here comes from that report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createBridge } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { TOOLS, validateCall } from '../src/tools.js';
import { TOOL_GROUPS, toolIndex } from '../src/tool-index.js';
import { TOOL_CATEGORIES, calculatePriority } from '../src/priority-engine.js';
import { createDocumentNavigationTracker } from '../extension/navigation-settle.js';
import { pageOperation } from '../extension/page.js';
import { mcpToolCall } from '../src/mcp-call.js';

const tool = name => TOOLS.find(entry => entry.name === name);
const sha256Of = bytes => createHash('sha256').update(bytes).digest('hex');

// Boots a bridge on port 0 against a temp config file and attaches one fake
// extension over the real WebSocket protocol. reply(msg) chooses each result.
async function startBridge(t, { fileConfig = {}, runtimeConfig = {}, reply = () => ({ status: 'success' }) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1222-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const agentToken = 'a'.repeat(64);
  const extensionToken = 'b'.repeat(64);
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    port: 19387, agentToken, extensionToken, uploadRoots: [], uploadMaxBytes: 16 * 1024 * 1024, ...fileConfig
  }));
  const bridge = createBridge({ port: 0, agentToken, extensionToken, uploadRoots: [], ...runtimeConfig }, { uploadConfigPath: configFile });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/extension`, { origin: `chrome-extension://${'a'.repeat(32)}` });
  await once(ws, 'open');
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', token: extensionToken }));
  assert.equal(JSON.parse((await ready)[0]).type, 'ready');
  const seen = [];
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'command') return;
    seen.push({ name: msg.name, args: msg.args });
    ws.send(JSON.stringify({ type: 'result', id: msg.id, result: reply(msg) }));
  });
  t.after(() => ws.close());
  return { bridge, ws, seen, configFile, dir, agentToken, extensionToken };
}

// ------------------------------------------------- P2-1: outputRoots

test('loadConfig accepts outputRoots and defaults it to an empty list', t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1222-cfg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = { port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64) };
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify(base));
  assert.deepEqual(loadConfig(false, file).outputRoots, []);
  writeFileSync(file, JSON.stringify({ ...base, outputRoots: ['C:/one', 'C:/two'] }));
  assert.deepEqual(loadConfig(false, file).outputRoots, ['C:/one', 'C:/two']);
  for (const bad of ['C:/one', [''], [42]]) {
    writeFileSync(file, JSON.stringify({ ...base, outputRoots: bad }));
    assert.throws(() => loadConfig(false, file), /Invalid local configuration/, JSON.stringify(bad));
  }
});

test('outputRoots governs screenshot/eval output, hot-reloads, and falls back to uploadRoots when unset', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1222-out-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const upload = join(dir, 'upload');
  const output = join(dir, 'output');
  mkdirSync(upload);
  mkdirSync(output);
  const bytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');
  const env = await startBridge(t, {
    fileConfig: { uploadRoots: [upload] },
    runtimeConfig: { uploadRoots: [upload] },
    reply: msg => msg.name === 'browser_eval'
      ? { ok: true, status: 'success', type: 'string', value: 'hello world', valueTruncated: false, channel: 'main_world', elapsedMs: 2 }
      : { data: bytes.toString('base64'), mimeType: 'image/png', sideEffects: [] }
  });

  // Backward compatible fallback: with no outputRoots configured, uploadRoots
  // is still the allowlist for savePath, exactly as in 0.58.0.
  assert.equal(env.bridge.status().outputRoots, 0);
  const fallback = await env.bridge.call('browser_screenshot', { tabId: 1, savePath: join(upload, 'fallback.png') });
  assert.equal(fallback.saved.sha256, sha256Of(bytes));
  assert.deepEqual(readFileSync(join(upload, 'fallback.png')), bytes);

  // Hot-read: adding outputRoots to config.json takes effect without a restart.
  const current = JSON.parse(readFileSync(env.configFile, 'utf8'));
  writeFileSync(env.configFile, JSON.stringify({ ...current, outputRoots: [output] }));
  const future = new Date(Date.now() + 60000);
  utimesSync(env.configFile, future, future);
  assert.equal(env.bridge.status().outputRoots, 1);

  const savedOut = await env.bridge.call('browser_screenshot', { tabId: 1, savePath: join(output, 'shot.png') });
  assert.equal(savedOut.saved.path, join(output, 'shot.png'));
  assert.equal(savedOut.saved.sha256, sha256Of(bytes));
  assert.deepEqual(readFileSync(join(output, 'shot.png')), bytes);

  // Once outputRoots is set, uploadRoots is no longer the fallback for saves.
  const denied = await env.bridge.call('browser_screenshot', { tabId: 1, savePath: join(upload, 'no-longer.png') });
  assert.equal(denied.status, 'denied');
  assert.equal(denied.reason, 'save_path_not_allowed');
  assert.equal(denied.dispatched, false);
  assert.match(denied.message, /allow-output-root/);
  assert.match(denied.message, /outputRoots/);
  assert.match(denied.recommendedNextAction, /output root/i);

  // browser_eval resultPath shares the same output roots.
  const evalSaved = await env.bridge.call('browser_eval', { tabId: 1, expression: '1+1', resultPath: join(output, 'result.txt') });
  assert.equal(evalSaved.status, 'success');
  assert.equal(evalSaved.saved.sha256, sha256Of(Buffer.from('hello world', 'utf8')));
  assert.equal(readFileSync(join(output, 'result.txt'), 'utf8'), 'hello world');
});

test('cli allow-output-root adds a deduplicated absolute root to config.json', t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1222-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  const outA = join(dir, 'out-a');
  const outB = join(dir, 'out-b');
  mkdirSync(stateDir);
  mkdirSync(outA);
  mkdirSync(outB);
  writeFileSync(join(stateDir, 'config.json'), JSON.stringify({
    port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64)
  }));
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));
  const run = (...cliArgs) => JSON.parse(execFileSync(process.execPath, [join(repoRoot, 'src', 'cli.js'), ...cliArgs], {
    cwd: repoRoot, env: { ...process.env, AIB_STATE_DIR: stateDir }, encoding: 'utf8'
  }));
  const first = run('allow-output-root', outA);
  assert.equal(first.count, 1);
  assert.equal(first.allowedOutputRoot, realpathSync(outA));
  const second = run('allow-output-root', outB);
  assert.equal(second.count, 2);
  const again = run('allow-output-root', outA);
  assert.equal(again.count, 2, 'the same root is not added twice');
  const saved = JSON.parse(readFileSync(join(stateDir, 'config.json'), 'utf8'));
  assert.deepEqual(saved.outputRoots, [realpathSync(outA), realpathSync(outB)]);
  assert.equal(saved.port, 19387);
});

// ------------------------------------------------- P3-1: reload documented

test('the document navigation tracker records commits/completions for one tab and stops cleanly', () => {
  let nowValue = 1000;
  let emit = null;
  let unsubscribed = false;
  const tracker = createDocumentNavigationTracker({
    tabId: 7,
    subscribe: fn => { emit = fn; return () => { unsubscribed = true; }; },
    now: () => nowValue
  });
  assert.equal(tracker.observed(), false);
  // Another tab's lifecycle is ignored.
  emit({ kind: 'committed', tabId: 8, frameId: 0, url: 'https://other.test' });
  assert.equal(tracker.events().length, 0);
  assert.equal(tracker.observed(), false);
  // A loading hint without a URL is not evidence of a document commit.
  emit({ kind: 'loading', tabId: 7, frameId: 0, url: null });
  assert.equal(tracker.observed(), false);

  nowValue = 1100;
  emit({ kind: 'committed', tabId: 7, frameId: 0, url: 'https://wcjs.sbj.cnipa.gov.cn/list', transitionType: 'reload' });
  assert.equal(tracker.observed(), true);
  assert.equal(tracker.committed().transitionType, 'reload');
  assert.equal(tracker.completeAt(), null);

  nowValue = 1200;
  emit({ kind: 'completed', tabId: 7, frameId: 0, url: 'https://wcjs.sbj.cnipa.gov.cn/list' });
  assert.equal(tracker.completeAt(), 1200);
  assert.equal(tracker.completed().url, 'https://wcjs.sbj.cnipa.gov.cn/list');

  tracker.stop();
  assert.equal(unsubscribed, true);
  assert.equal(tracker.stopped, true);
  emit({ kind: 'completed', tabId: 7, frameId: 0, url: 'https://later.test' });
  assert.equal(tracker.events().length, 3, 'events after stop are not recorded');

  // The event buffer is bounded, keeping the newest 200 entries.
  const many = createDocumentNavigationTracker({ tabId: 1 });
  for (let i = 0; i < 205; i += 1) many.record({ kind: 'loading', tabId: 1, url: `https://x.test/${i}` });
  assert.equal(many.events().length, 200);
  assert.equal(many.events()[0].url, 'https://x.test/5');
  assert.equal(many.events()[199].url, 'https://x.test/204');

  // A throwing subscriber or a null subscribe must not break construction.
  const broken = createDocumentNavigationTracker({ tabId: 1, subscribe: () => { throw new Error('listener failed'); } });
  assert.equal(broken.observed(), false);
  const bare = createDocumentNavigationTracker();
  bare.record({ kind: 'committed', tabId: 3, frameId: 0, url: 'https://x.test' });
  assert.equal(bare.observed(), true);
});

// ------------------------------------------------- P2-2: settle probe + schema

function settleProbe({ images = [], fonts = undefined, readyState = 'complete', visibilityState = 'hidden' } = {}) {
  const document = { readyState, visibilityState, images, fonts };
  const context = vm.createContext({
    location: { protocol: 'https:', origin: 'https://fixture.test', href: 'https://fixture.test/list' },
    document
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return () => run('browser_settle_probe', {}, ['https://fixture.test'], false);
}

test('browser_settle_probe reports loading images, fonts and document state without waiting', async () => {
  const probe = settleProbe({
    images: [
      { complete: true, naturalWidth: 120, currentSrc: 'https://fixture.test/thumb-1.png' },
      { complete: false, naturalWidth: 0, src: 'https://fixture.test/thumb-2.png' },
      { complete: true, naturalWidth: 0, src: 'https://fixture.test/broken.png' }
    ],
    fonts: {
      status: 'loading',
      forEach: callback => {
        callback({ status: 'loading' });
        callback({ status: 'loaded' });
        callback({ status: 'loading' });
      }
    }
  });
  const state = await probe();
  assert.equal(state.url, 'https://fixture.test/list');
  assert.equal(state.readyState, 'complete');
  assert.equal(state.visibilityState, 'hidden');
  assert.equal(state.imagesTotal, 3);
  assert.equal(state.imagesPending, 1);
  assert.equal(state.imagesCompleteWithoutPixels, 1);
  assert.equal(state.fontsPending, 2);
  assert.equal(state.fontsStatus, 'loading');

  const bare = settleProbe({ images: [], readyState: 'interactive', visibilityState: 'visible' });
  const bareState = await bare();
  assert.equal(bareState.imagesTotal, 0);
  assert.equal(bareState.imagesPending, 0);
  assert.equal(bareState.fontsPending, 0);
  assert.equal(bareState.fontsStatus, null);
  assert.equal(bareState.readyState, 'interactive');
  assert.equal(bareState.visibilityState, 'visible');
});

test('browser_screenshot schema exposes fullPage, clip and settle with bounds', () => {
  const shot = tool('browser_screenshot');
  const props = shot.inputSchema.properties;
  assert.equal(props.fullPage.type, 'boolean');
  assert.equal(props.clip.type, 'object');
  assert.equal(props.clip.properties.x.minimum, 0);
  assert.equal(props.clip.properties.y.minimum, 0);
  assert.equal(props.clip.properties.width.minimum, 1);
  assert.equal(props.clip.properties.height.minimum, 1);
  assert.equal(props.clip.properties.scale.minimum, 0.1);
  assert.equal(props.clip.properties.scale.maximum, 4);
  assert.deepEqual(props.settle.type, ['boolean', 'object']);
  assert.equal(props.settle.properties.waitForImages.type, 'boolean');
  assert.equal(props.settle.properties.quietMs.minimum, 50);
  assert.equal(props.settle.properties.quietMs.maximum, 10000);
  assert.equal(props.settle.properties.frames.minimum, 2);
  assert.equal(props.settle.properties.frames.maximum, 10);
  assert.equal(props.settle.properties.timeoutMs.minimum, 100);
  assert.equal(props.settle.properties.timeoutMs.maximum, 30000);
  assert.match(shot.description, /fullPage/);
  assert.match(shot.description, /Page\.getLayoutMetrics/);
  assert.match(shot.description, /settle/);
  assert.match(shot.description, /pageState/);
  assert.match(shot.description, /outputRoots/);
  assert.match(tool('browser_capture_element').description, /outputRoots/);
  assert.match(tool('browser_eval').description, /output root/);
});

test('browser_screenshot validation rejects conflicting shapes and out-of-range settle fields before queueing', () => {
  validateCall('browser_screenshot', { tabId: 1 });
  validateCall('browser_screenshot', { tabId: 1, fullPage: true });
  validateCall('browser_screenshot', { tabId: 1, clip: { width: 100, height: 50 } });
  validateCall('browser_screenshot', { tabId: 1, clip: { x: 10, y: 20, width: 100, height: 50, scale: 2 } });
  validateCall('browser_screenshot', { tabId: 1, settle: true });
  validateCall('browser_screenshot', { tabId: 1, settle: false });
  validateCall('browser_screenshot', { tabId: 1, fullPage: true, settle: { waitForImages: false, quietMs: 50, frames: 10, timeoutMs: 30000 } });

  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, fullPage: true, clip: { width: 10, height: 10 } }), /not both/i);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: [] }), /Invalid clip/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: { width: 0, height: 10 } }), /clip\.width/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: { width: 10, height: -1 } }), /clip\.height/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: { x: -5, width: 10, height: 10 } }), /clip\.x/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: { width: 10, height: 10, zoom: 2 } }), /Unknown argument: clip\.zoom/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, clip: { width: 10, height: 10, scale: 8 } }), /clip\.scale/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: 'yes' }), /Invalid settle/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: { delay: 5 } }), /Unknown argument: settle\.delay/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: { waitForImages: 'yes' } }), /settle\.waitForImages/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: { quietMs: 10 } }), /settle\.quietMs/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: { frames: 1 } }), /settle\.frames/);
  assert.throws(() => validateCall('browser_screenshot', { tabId: 1, settle: { timeoutMs: 50 } }), /settle\.timeoutMs/);
});

// ------------------------------------------------- P3-2: commandId + ledger lookup

test('a write sent without commandId returns a generated id that browser_command_status can read back', async t => {
  const env = await startBridge(t, {
    reply: msg => msg.name === 'browser_click'
      ? { status: 'success', dispatched: true, outcome: 'dom_changed' }
      : { status: 'success', value: 'ok' }
  });

  const clicked = await env.bridge.call('browser_click', { tabId: 1, ref: 'e1' });
  assert.equal(clicked.status, 'success');
  assert.equal(clicked.commandIdGenerated, true);
  assert.match(clicked.commandId, /^[0-9a-f-]{36}$/);

  const looked = await env.bridge.call('browser_command_status', { commandId: clicked.commandId });
  assert.equal(looked.status, 'success');
  assert.equal(looked.found, true);
  assert.equal(looked.commandId, clicked.commandId);
  assert.equal(looked.record.tool, 'browser_click');
  assert.equal(looked.record.outcome, 'success');
  assert.equal(looked.record.dispatched, true);
  assert.equal(typeof looked.record.recordedAt, 'string');
  assert.ok(Number.isFinite(looked.record.ageMs) && looked.record.ageMs >= 0);
  assert.equal(typeof looked.record.paramsHash, 'string');

  // A caller-supplied id is kept as-is (and replay still suppresses a second dispatch).
  const supplied = await env.bridge.call('browser_click', { tabId: 1, ref: 'e2', commandId: 'manual-cmd-1' });
  assert.equal(supplied.status, 'success');
  assert.equal(supplied.commandIdGenerated, undefined);
  const dispatchedBefore = env.seen.length;
  const replay = await env.bridge.call('browser_click', { tabId: 1, ref: 'e2', commandId: 'manual-cmd-1' });
  assert.equal(replay.status, 'duplicate_suppressed');
  assert.equal(replay.replayed, true);
  assert.equal(replay.dispatched, false);
  assert.equal(env.seen.length, dispatchedBefore, 'a replayed commandId must not reach the extension again');
  const mismatch = await env.bridge.call('browser_click', { tabId: 1, ref: 'e3', commandId: 'manual-cmd-1' });
  assert.equal(mismatch.status, 'denied');
  assert.equal(mismatch.reason, 'command_id_params_mismatch');
  assert.match(mismatch.recommendedNextAction, /omit commandId/);
  const lookedSupplied = await env.bridge.call('browser_command_status', { commandId: 'manual-cmd-1' });
  assert.equal(lookedSupplied.found, true);
  assert.equal(lookedSupplied.record.tool, 'browser_click');

  // Reads are not issued a generated id and never enter the ledger.
  const read = await env.bridge.call('browser_read', { tabId: 1 });
  assert.equal(read.status, 'success');
  assert.equal(read.commandId, undefined);
  assert.equal(read.commandIdGenerated, undefined);
  const unknown = await env.bridge.call('browser_command_status', { commandId: 'never-recorded-id' });
  assert.equal(unknown.status, 'not_found');
  assert.equal(unknown.found, false);
  assert.equal(unknown.retryable, false);
  assert.ok(unknown.recommendedNextAction);
});

// ------------------------------------------------- P3-3: browser_wait_for

test('browser_wait_for is a first-class read-only condition wait', () => {
  const wait = tool('browser_wait_for');
  assert.ok(wait);
  assert.equal(wait.annotations.readOnlyHint, true);
  assert.deepEqual(wait.inputSchema.required, ['tabId', 'expression']);
  assert.equal(wait.inputSchema.properties.timeoutMs.minimum, 100);
  assert.equal(wait.inputSchema.properties.timeoutMs.maximum, 30000);
  assert.equal(wait.inputSchema.properties.pollMs.minimum, 50);
  assert.equal(wait.inputSchema.properties.pollMs.maximum, 2000);
  validateCall('browser_wait_for', { tabId: 1, expression: 'window.__appReady === true' });
  validateCall('browser_wait_for', { tabId: 1, expression: 'document.readyState', timeoutMs: 100, pollMs: 50 });
  assert.throws(() => validateCall('browser_wait_for', { tabId: 1 }), /expression/);
  assert.throws(() => validateCall('browser_wait_for', { tabId: 1, expression: '' }));
  assert.throws(() => validateCall('browser_wait_for', { tabId: 1, expression: 'x', timeoutMs: 50 }));
  assert.throws(() => validateCall('browser_wait_for', { tabId: 1, expression: 'x', pollMs: 5000 }));
});

// ------------------------------------------------- discovery + scheduling

test('tool index and priority categories include the two new tools', () => {
  const read = TOOL_GROUPS.find(group => group.id === 'read');
  const debug = TOOL_GROUPS.find(group => group.id === 'debug');
  assert.ok(read.tools.includes('browser_wait_for'));
  assert.ok(debug.tools.includes('browser_command_status'));
  const index = toolIndex({});
  assert.ok(index.index.includes('browser_wait_for'));
  assert.ok(index.index.includes('browser_command_status'));
  assert.ok(Buffer.byteLength(index.index, 'utf8') < 4000, 'the index must stay under the 4 KB budget');

  // Every tool category entry must be a real tool name; a misspelling silently
  // falls through to the default score of 70 and the whole tier does nothing.
  const names = new Set(TOOLS.map(entry => entry.name));
  for (const [category, config] of Object.entries(TOOL_CATEGORIES)) {
    const unknown = config.tools.filter(name => !names.has(name));
    assert.deepEqual(unknown, [], `${category} lists names that are not tools`);
  }
  assert.ok(TOOL_CATEGORIES.read.tools.includes('browser_wait_for'));
  assert.ok(TOOL_CATEGORIES.read.tools.includes('browser_command_status'));
  assert.equal(calculatePriority({ name: 'browser_wait_for' }).score, 10);
  assert.equal(calculatePriority({ name: 'browser_command_status' }).score, 10);
});

// ------------------------------------------------- extension wiring

test('worker and page sources carry settle, fullPage/clip, navigation tracking and wait_for', () => {
  const worker = readFileSync(new URL('../extension/worker.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../extension/page.js', import.meta.url), 'utf8');

  // P3-1: document lifecycle tracking for a reload that keeps the URL.
  assert.match(worker, /import \{ createDocumentNavigationTracker \} from '\.\/navigation-settle\.js'/);
  assert.match(worker, /const watchDocumentNavigation = \(\) => \{/);
  assert.match(worker, /const expectCoveredByDocumentNavigation = \(expect, urlNow\) => \{/);
  assert.match(worker, /const navigationOutcome = async \(\) => \{/);
  assert.match(worker, /expectCoveredByDocumentNavigation\(args\.expect, to\)/);
  assert.match(worker, /document_replaced_by_reload/);
  assert.match(worker, /expect: args\.expect,\s*\r?\n\s*timeoutMs: args\.timeoutMs \?\? 3000,/);
  assert.match(worker, /navWatch\.stop\(\)/);

  // P2-2: settle loop plus probe; P2-3: fullPage and clip.
  assert.match(page, /if \(name === 'browser_settle_probe'\) \{/);
  assert.match(worker, /page\('browser_settle_probe'\)/);
  assert.match(worker, /const settleRequested = rawSettle === true/);
  assert.match(worker, /if \(lastData !== null && stable >= settleConfig\.frames\) \{ settled = true; break; \}/);
  assert.match(worker, /const wantsFullPage = args\.fullPage === true;/);
  assert.match(worker, /Page\.getLayoutMetrics/);
  assert.match(worker, /captureBeyondViewport\s*[:=]\s*true/);
  assert.match(worker, /Pass either fullPage:true or clip, not both\./);
  assert.match(worker, /Page\.screencastFrameAck/);
  assert.match(worker, /warmFrames\(tab, send, 1500, settleConfig \? \{ keepAlive: true \} : \{\}\)/);
  assert.match(worker, /settled, timedOut, waitedMs: Date\.now\(\) - startedAt,/);

  // P3-3: browser_wait_for executes in the worker and is on the whitelist.
  assert.match(worker, /if \(name === 'browser_wait_for'\) \{/);
  assert.match(worker, /status: 'matched', matched: true/);
  assert.match(worker, /status: 'timeout', matched: false/);
  assert.match(worker, /'browser_wait', 'browser_wait_for', 'browser_select'/);
});

// ------------------------------------------------- MCP metadata

test('MCP screenshot text block carries pageState, settle and fullPage metadata', async () => {
  const bytes = Buffer.from('png-bytes-for-metadata');
  const pageState = {
    url: 'https://wcjs.sbj.cnipa.gov.cn/list', readyState: 'complete', visibilityState: 'hidden',
    imagesTotal: 4, imagesPending: 0, imagesCompleteWithoutPixels: 0, fontsPending: 0, fontsStatus: 'loaded'
  };
  const settle = {
    requested: true, settled: true, timedOut: false, waitedMs: 420, framesCaptured: 2, consecutiveStable: 2,
    waitForImages: true, quietMs: 300, requiredFrames: 2, timeoutMs: 8000,
    imagesTotal: 4, imagesPending: 0, imagesCompleteWithoutPixels: 0, fontsPending: 0, fontsStatus: 'loaded',
    readyState: 'complete', visibilityState: 'hidden'
  };
  const reply = await mcpToolCall('browser_screenshot', {}, async () => ({ result: {
    data: bytes.toString('base64'), mimeType: 'image/png', sideEffects: [], pageState, settle,
    fullPage: true, pageSize: { width: 1280, height: 4272 }
  } }));
  assert.deepEqual(reply.content.map(block => block.type), ['image', 'text']);
  assert.equal(reply.content[0].data, bytes.toString('base64'));
  assert.ok(!reply.content[1].text.includes(bytes.toString('base64')), 'metadata must not repeat the base64 payload');
  const meta = JSON.parse(reply.content[1].text);
  assert.deepEqual(meta.pageState, pageState);
  assert.deepEqual(meta.settle, settle);
  assert.equal(meta.fullPage, true);
  assert.deepEqual(meta.pageSize, { width: 1280, height: 4272 });
  assert.equal(meta.mimeType, 'image/png');
});
