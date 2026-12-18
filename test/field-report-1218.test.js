// CNIPA 2026-12-18 field report: silent service exits with no client retry,
// screenshot saving without a first-class interface, browser_eval's 8000-char
// hard cap with no large-result exit, and verified navigation replies that did
// not say where the tab ended up. Every test here comes from that report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createBridge } from '../src/server.js';
import { connectionErrorKind, fetchWithServiceRetry, SERVICE_DOWN_RETRY_DELAYS_MS } from '../src/client.js';
import { errorSurfaceFields, listToolsForProfile, listToolsOrdered, CORE_TOOL_PROFILE } from '../src/tool-surface.js';
import { urlAfterSettle } from '../extension/navigation-settle.js';
import { evalInPage, EVAL_MAX_RESULT_CHARS } from '../extension/eval-main.js';
import { mcpToolCall } from '../src/mcp-call.js';
import { TOOLS } from '../src/tools.js';

const tool = name => TOOLS.find(entry => entry.name === name);
const sha256Of = bytes => createHash('sha256').update(bytes).digest('hex');
const refusedError = () => Object.assign(new Error('fetch failed'), {
  cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:19387'), { code: 'ECONNREFUSED' })
});

// ------------------------------------------------- P0: silent service exits

test('a refused connection is retried across the watchdog relaunch window and then succeeds', async () => {
  const sleeps = [];
  let calls = 0;
  const result = await fetchWithServiceRetry('http://127.0.0.1:19387/call', () => ({ method: 'POST' }), {
    retryDelays: SERVICE_DOWN_RETRY_DELAYS_MS,
    sleep: async ms => { sleeps.push(ms); },
    fetch: async () => { calls++; if (calls < 3) throw refusedError(); return { ok: true }; }
  });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, SERVICE_DOWN_RETRY_DELAYS_MS.slice(0, 2));
  assert.deepEqual(result, { ok: true });
  const totalWindow = SERVICE_DOWN_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
  assert.ok(totalWindow >= 8000, 'the retry window must cover the watchdog relaunch cycle');
});

test('a service that never listens fails as SERVICE_DOWN retryable with retryAfterMs', async () => {
  const sleeps = [];
  let calls = 0;
  const error = await fetchWithServiceRetry('http://127.0.0.1:19387/call', () => ({}), {
    retryDelays: [1, 2],
    sleep: async ms => { sleeps.push(ms); },
    fetch: async () => { calls++; throw refusedError(); }
  }).then(() => null, e => e);
  assert.ok(error);
  assert.equal(error.code, 'SERVICE_DOWN');
  assert.equal(error.reason, 'service_down');
  assert.equal(error.state, 'service-down');
  assert.equal(error.retryable, true);
  assert.equal(error.retryAfterMs, 2000);
  assert.equal(error.nextStep.tool, 'browser_health');
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1, 2]);
});

test('a timeout or a reset is never replayed and is not marked retryable', async () => {
  let timeoutCalls = 0;
  const timedOut = await fetchWithServiceRetry('http://127.0.0.1:1/call', () => ({}), {
    retryDelays: [1, 2, 3],
    sleep: async () => { throw new Error('must not sleep'); },
    fetch: async () => { timeoutCalls++; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }
  }).then(() => null, e => e);
  assert.equal(timeoutCalls, 1);
  assert.equal(timedOut.code, 'SERVICE_TIMEOUT');
  assert.equal(timedOut.retryable, false);
  assert.equal(timedOut.nextStep.tool, 'browser_health');

  let resetCalls = 0;
  const reset = Object.assign(new Error('fetch failed'), {
    cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
  });
  const failed = await fetchWithServiceRetry('http://127.0.0.1:1/call', () => ({}), {
    retryDelays: [1, 2, 3],
    sleep: async () => { throw new Error('must not sleep'); },
    fetch: async () => { resetCalls++; throw reset; }
  }).then(() => null, e => e);
  assert.equal(resetCalls, 1, 'a reset may have reached the service: replaying a write is not safe');
  assert.equal(failed.code, 'SERVICE_DOWN');
  assert.equal(failed.reason, 'service_connection_failed');
  assert.equal(failed.retryable, false);
  assert.equal(failed.retryAfterMs, undefined);
});

test('connectionErrorKind reads nested cause codes from an AggregateError', () => {
  assert.equal(connectionErrorKind(refusedError()), 'refused');
  assert.equal(connectionErrorKind({ code: 'ECONNREFUSED' }), 'refused');
  assert.equal(connectionErrorKind({ cause: { errors: [{ code: 'ECONNREFUSED' }] } }), 'refused');
  assert.equal(connectionErrorKind({ name: 'TimeoutError' }), 'timeout');
  assert.equal(connectionErrorKind({ message: 'boom' }), 'connection');
});

test('the MCP error surface carries retryable, retryAfterMs and state', () => {
  const fields = errorSurfaceFields({ code: 'SERVICE_DOWN', retryable: true, retryAfterMs: 2000, state: 'service-down', nextStep: { tool: 'browser_health' } });
  assert.equal(fields.retryable, true);
  assert.equal(fields.retryAfterMs, 2000);
  assert.equal(fields.state, 'service-down');
  assert.equal(fields.code, 'SERVICE_DOWN');
  assert.equal(fields.nextStep.tool, 'browser_health');
  const plain = errorSurfaceFields(new Error('nope'));
  assert.equal(plain.retryable, undefined);
  assert.equal(plain.retryAfterMs, undefined);
});

test('the client keeps the structured fields the service put on a 400 body', () => {
  const client = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
  assert.match(client, /for \(const key of \['code', 'reason', 'suggestedTools', 'toolSurface'\]\)/);
  assert.match(client, /if \(result\.retryable === true\) error\.retryable = true/);
  assert.match(client, /error\.retryAfterMs = result\.retryAfterMs/);
});

// ------------------------------------------------- P0: /status + watchdog

test('/status reports eventLoopDelay so a busy service is distinguishable from a dead one', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1218-el-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: []
  }));
  const bridge = createBridge({ port: 0, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [] }, { uploadConfigPath: configFile });
  await bridge.listen();
  t.after(() => bridge.close());
  const end = Date.now() + 70;
  while (Date.now() < end) { /* hold the loop so the monitor records a sample */ }
  await new Promise(resolve => setTimeout(resolve, 30));
  const status = bridge.status();
  assert.equal(status.eventLoopDelay.resolutionMs, 20);
  assert.ok(status.eventLoopDelay.samples >= 1, 'the monitor must record samples while the service runs');
  assert.equal(typeof status.eventLoopDelay.meanMs, 'number');
  assert.equal(typeof status.eventLoopDelay.maxMs, 'number');
  const watchdog = readFileSync(new URL('../scripts/watch-service.ps1', import.meta.url), 'utf8');
  assert.match(watchdog, /-TimeoutSec 8/);
  assert.doesNotMatch(watchdog, /-TimeoutSec 3\b/);
});

// ------------------------------------------------- P0: screenshot savePath

test('browser_screenshot savePath writes the PNG and returns path, bytes and sha256', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1218-shot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root');
  mkdirSync(root);
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [root], uploadMaxBytes: 16 * 1024 * 1024
  }));
  const bytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');
  const reply = name => name === 'browser_screenshot'
    ? { data: bytes.toString('base64'), mimeType: 'image/png', sideEffects: false, warmup: false }
    : { selected: true };
  const bridge = createBridge({ port: 0, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [root] }, { uploadConfigPath: configFile });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/extension`, { origin: `chrome-extension://${'a'.repeat(32)}` });
  await once(ws, 'open');
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', token: 'b'.repeat(64) }));
  assert.equal(JSON.parse((await ready)[0]).type, 'ready');
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'command') return;
    ws.send(JSON.stringify({ type: 'result', id: msg.id, result: reply(msg.name) }));
  });
  t.after(() => ws.close());

  const target = join(root, 'captcha.png');
  const result = await bridge.call('browser_screenshot', { tabId: 1, savePath: target });
  assert.ok(result.saved, 'the saved block must be present');
  assert.equal(result.saved.path, target);
  assert.equal(result.saved.bytes, bytes.length);
  assert.equal(result.saved.sha256, sha256Of(bytes));
  assert.equal(result.saved.mimeType, 'image/png');
  assert.equal(result.data, bytes.toString('base64'), 'the inline capture stays available for MCP');
  assert.deepEqual(readFileSync(target), bytes);

  // An existing file is refused before anything is queued or overwritten.
  const second = await bridge.call('browser_screenshot', { tabId: 1, savePath: target });
  assert.equal(second.status, 'denied');
  assert.equal(second.reason, 'save_path_exists');
  assert.equal(second.dispatched, false);
  assert.deepEqual(readFileSync(target), bytes);

  // overwrite:true replaces it.
  writeFileSync(target, 'old bytes');
  const third = await bridge.call('browser_screenshot', { tabId: 1, savePath: target, overwrite: true });
  assert.equal(third.saved.sha256, sha256Of(bytes));
  assert.deepEqual(readFileSync(target), bytes);
});

test('savePath/resultPath outside the upload roots are denied before the extension is called', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1218-deny-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root');
  const outside = join(dir, 'outside');
  mkdirSync(root); mkdirSync(outside);
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [root], uploadMaxBytes: 1024
  }));
  let calls = 0;
  const bridge = createBridge({ port: 0, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [] }, { uploadConfigPath: configFile });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/extension`, { origin: `chrome-extension://${'a'.repeat(32)}` });
  await once(ws, 'open');
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', token: 'b'.repeat(64) }));
  assert.equal(JSON.parse((await ready)[0]).type, 'ready');
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'command') return;
    calls++;
    ws.send(JSON.stringify({ type: 'result', id: msg.id, result: { data: 'aGVsbG8=', mimeType: 'image/png' } }));
  });
  t.after(() => ws.close());

  const refused = await bridge.call('browser_screenshot', { tabId: 1, savePath: join(outside, 'shot.png') });
  assert.equal(refused.status, 'denied');
  assert.equal(refused.reason, 'save_path_not_allowed');
  assert.equal(refused.dispatched, false);
  assert.ok(refused.recommendedNextAction);

  const relative = await bridge.call('browser_screenshot', { tabId: 1, savePath: 'shot.png' });
  assert.equal(relative.status, 'denied');
  assert.equal(relative.reason, 'save_path_not_absolute');

  const missingDir = await bridge.call('browser_screenshot', { tabId: 1, savePath: join(root, 'nope', 'shot.png') });
  assert.equal(missingDir.status, 'denied');
  assert.equal(missingDir.reason, 'save_dir_missing');

  const evalDenied = await bridge.call('browser_eval', { tabId: 1, expression: '1', resultPath: join(outside, 'out.txt') });
  assert.equal(evalDenied.status, 'denied');
  assert.equal(evalDenied.reason, 'save_path_not_allowed');
  assert.equal(calls, 0, 'a refused path must not cost an extension round trip');

  // A symlink inside the root pointing outside must be refused as a link.
  const link = join(root, 'link.png');
  let made = true;
  try { symlinkSync(join(outside, 'target.png'), link, 'file'); } catch { made = false; }
  if (made) {
    const linked = await bridge.call('browser_screenshot', { tabId: 1, savePath: link, overwrite: true });
    assert.equal(linked.status, 'denied');
    assert.equal(linked.reason, 'save_path_symlink');
    assert.equal(calls, 0);
  }
  assert.ok(!existsSync(join(outside, 'shot.png')));
});

test('browser_eval resultPath writes the full value and omits the inline copy', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aib-fr1218-eval-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root');
  mkdirSync(root);
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify({
    port: 19387, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [root], uploadMaxBytes: 16 * 1024 * 1024
  }));
  const big = 'data:image/png;base64,' + 'A'.repeat(60000);
  const seen = [];
  const bridge = createBridge({ port: 0, agentToken: 'a'.repeat(64), extensionToken: 'b'.repeat(64), uploadRoots: [root] }, { uploadConfigPath: configFile });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/extension`, { origin: `chrome-extension://${'a'.repeat(32)}` });
  await once(ws, 'open');
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', token: 'b'.repeat(64) }));
  assert.equal(JSON.parse((await ready)[0]).type, 'ready');
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'command') return;
    seen.push({ name: msg.name, args: msg.args });
    if (msg.name === 'browser_eval') {
      ws.send(JSON.stringify({ type: 'result', id: msg.id, result: {
        ok: true, status: 'success', type: 'string', value: big, valueTruncated: false, channel: 'main_world', elapsedMs: 4
      } }));
    } else {
      ws.send(JSON.stringify({ type: 'result', id: msg.id, result: { selected: true } }));
    }
  });
  t.after(() => ws.close());

  const target = join(root, 'qr.txt');
  const result = await bridge.call('browser_eval', { tabId: 1, expression: 'qr', resultPath: target });
  assert.equal(result.status, 'success');
  assert.equal(result.value, undefined, 'the inline copy must be omitted when saved');
  assert.equal(result.valueOmitted, true);
  assert.ok(result.saved);
  assert.equal(result.saved.path, target);
  assert.equal(result.saved.bytes, Buffer.byteLength(big, 'utf8'));
  assert.equal(result.saved.sha256, sha256Of(Buffer.from(big, 'utf8')));
  assert.equal(result.saved.chars, big.length);
  assert.equal(result.saved.type, 'string');
  assert.equal(result.saved.truncated, false);
  assert.equal(readFileSync(target, 'utf8'), big);
  // The worker has to know resultPath was requested so it lifts its inline cap.
  assert.equal(seen[0].args.resultPath, target);

  // Existing file refused without overwrite:true.
  const again = await bridge.call('browser_eval', { tabId: 1, expression: 'qr', resultPath: target });
  assert.equal(again.status, 'denied');
  assert.equal(again.reason, 'save_path_exists');
  assert.equal(seen.length, 1);
});

// ------------------------------------------------- eval caps / schema

test('a large preview budget lets eval return whole collections instead of 40 items', async () => {
  assert.equal(EVAL_MAX_RESULT_CHARS, 2000000);
  const small = await evalInPage('Array.from({ length: 60 }, (_, i) => i)', {});
  const smallData = JSON.parse(small.valueText);
  assert.equal(smallData.length, 60);
  assert.equal(smallData.shown, 40);
  const large = await evalInPage('Array.from({ length: 60 }, (_, i) => i)', { maxPreviewChars: 500000 });
  const largeData = JSON.parse(large.valueText);
  assert.equal(largeData.length, 60);
  assert.equal(largeData.shown, 60);
});

test('savePath, overwrite and resultPath are first-class schema arguments', () => {
  const shot = tool('browser_screenshot');
  assert.ok(shot.inputSchema.properties.savePath);
  assert.equal(shot.inputSchema.properties.overwrite.type, 'boolean');
  assert.match(shot.description, /savePath/);
  assert.match(shot.description, /sha256/);

  const capture = tool('browser_capture_element');
  assert.ok(capture.inputSchema.properties.savePath);
  assert.equal(capture.inputSchema.properties.overwrite.type, 'boolean');

  const evalTool = tool('browser_eval');
  assert.equal(evalTool.inputSchema.properties.resultPath.maxLength, 32767);
  assert.equal(evalTool.inputSchema.properties.overwrite.type, 'boolean');
  assert.match(evalTool.description, /resultPath/);
  // The field report tried `code` first because the description never named the
  // required argument: the first sentence now names both required arguments.
  const firstSentence = evalTool.description.split(/(?<=\.)\s/)[0];
  assert.match(firstSentence, /tabId/);
  assert.match(firstSentence, /expression/);
  assert.match(firstSentence, /never code or script/);
});

test('MCP screenshot text block carries bytes, sha256, sideEffects, warmup and saved without base64', async () => {
  const bytes = Buffer.from('hello screenshot bytes');
  const saved = { path: 'C:\\uploads\\shot.png', bytes: bytes.length, sha256: sha256Of(bytes), mimeType: 'image/png' };
  const reply = await mcpToolCall('browser_screenshot', {}, async () => ({ result: {
    data: bytes.toString('base64'), mimeType: 'image/png', sideEffects: false, warmup: true, saved
  } }));
  assert.deepEqual(reply.content.map(block => block.type), ['image', 'text']);
  assert.equal(reply.content[0].data, bytes.toString('base64'));
  assert.ok(!reply.content[1].text.includes(bytes.toString('base64')), 'metadata must not repeat the base64 payload');
  const meta = JSON.parse(reply.content[1].text);
  assert.equal(meta.mimeType, 'image/png');
  assert.equal(meta.bytes, bytes.length);
  assert.equal(meta.sha256, sha256Of(bytes));
  assert.equal(meta.sideEffects, false);
  assert.equal(meta.warmup, true);
  assert.deepEqual(meta.saved, saved);
});

test('AIB_MCP_TOOL_PROFILE=core lists only the core tools and keeps discovery reachable', () => {
  const all = listToolsOrdered();
  const core = listToolsForProfile('core');
  const names = core.map(t => t.name);
  assert.equal(core.length, CORE_TOOL_PROFILE.length);
  assert.deepEqual([...names].sort(), [...CORE_TOOL_PROFILE].sort());
  assert.ok(core.every(t => all.some(full => full.name === t.name)));
  assert.ok(names.includes('browser_tool_search') && names.includes('browser_tool_schema'));
  assert.equal(listToolsForProfile(undefined).length, all.length);
  assert.equal(listToolsForProfile('all').length, all.length);
  const mcp = readFileSync(new URL('../src/mcp.js', import.meta.url), 'utf8');
  assert.match(mcp, /listToolsForProfile\(process\.env\.AIB_MCP_TOOL_PROFILE\)/);
});

// ------------------------------------------------- navigation settle

test('urlAfterSettle rides out a navigation commit that lands after the verification throws', async () => {
  let current = 'https://example.test/old';
  let handler = null;
  let unsubscribed = false;
  const pending = urlAfterSettle({
    urlBefore: 'https://example.test/old',
    readUrl: async () => current,
    subscribe: fn => { handler = fn; return () => { unsubscribed = true; }; },
    tabId: 7,
    waitMs: 1000
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(handler);
  handler(8, { url: 'https://example.test/other-tab' });
  current = 'https://example.test/paid';
  handler(7, { url: 'https://example.test/paid' });
  const settled = await pending;
  assert.equal(settled.url, 'https://example.test/paid');
  assert.equal(settled.changed, true);
  assert.equal(settled.settled, true);
  assert.equal(unsubscribed, true);
  assert.ok(settled.waitedMs < 1000, 'settles on the event instead of waiting out the window');
});

test('urlAfterSettle times out without a change and reports the URL unchanged', async () => {
  const settled = await urlAfterSettle({
    urlBefore: 'https://example.test/old',
    readUrl: async () => 'https://example.test/old',
    subscribe: () => () => {},
    tabId: 1,
    waitMs: 15
  });
  assert.equal(settled.url, 'https://example.test/old');
  assert.equal(settled.changed, false);
  assert.equal(settled.settled, true);
  assert.ok(settled.waitedMs >= 10);
});

test('urlAfterSettle returns immediately on an already-changed URL and without a subscriber', async () => {
  const immediate = await urlAfterSettle({
    urlBefore: 'https://a.test', readUrl: async () => 'https://b.test',
    subscribe: () => { throw new Error('must not subscribe'); }, waitMs: 1000
  });
  assert.equal(immediate.url, 'https://b.test');
  assert.equal(immediate.changed, true);
  assert.equal(immediate.settled, true);

  const noSub = await urlAfterSettle({ urlBefore: 'https://a.test', readUrl: async () => 'https://a.test', waitMs: 1000 });
  assert.equal(noSub.settled, false);
  assert.equal(noSub.changed, false);

  const untilHit = await urlAfterSettle({
    urlBefore: null, readUrl: async () => 'https://a.test/done', until: url => url.endsWith('/done'), waitMs: 1000
  });
  assert.equal(untilHit.settled, true);
  assert.equal(untilHit.changed, false);
});

test('verified navigation replies carry tabUrlNow after a bounded settle', () => {
  const worker = readFileSync(new URL('../extension/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /import \{ urlAfterSettle \} from '\.\/navigation-settle\.js'/);
  assert.match(worker, /const navigationAfterSettle = async urlBefore =>/);
  assert.ok((worker.match(/tabUrlNow/g) ?? []).length >= 6, 'every interrupted/uncertain navigation reply names the current URL');
  assert.match(worker, /const settled = await tabUrlAfterSettle\(urlBefore, \{ waitMs: 2000, until: url => url\.includes\(args\.expectUrlContains\) \}\)/);
  assert.match(worker, /const settled = await navigationAfterSettle\(urlBefore\);\r?\n\s+if \(settled\.urlNow\) urlAfterSettled = settled\.urlNow;/);
});
