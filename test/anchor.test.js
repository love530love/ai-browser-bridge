// Saved anchors: salted-hash storage, deterministic relocation scoring and the
// public save/list/locate/delete contract. The page half of page.js is
// serialised into the page by chrome.scripting and cannot be imported, so the
// injected op is pinned at the source level while the service half runs against
// a real temp store and fake child calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS, validateCall } from '../src/tools.js';
import { TOOL_GROUPS, TOOL_ALIASES, groupsForGoal } from '../src/tool-index.js';
import { capabilityGuide } from '../src/capability-guide.js';
import { openAnchorStore, hashFeature, pageKey, tokenHash, scoreAnchor, ANCHOR_NAME_PATTERN } from '../src/anchor-store.js';
import { anchorCall } from '../src/anchor-tool.js';

const read = relative => readFileSync(new URL('../' + relative, import.meta.url), 'utf8');
const page = read('extension/page.js');
const worker = read('extension/worker.js');
const server = read('src/server.js');

const tempStore = () => join(mkdtempSync(join(tmpdir(), 'anchor-test-')), 'anchors.json');

function rawFeature(overrides = {}) {
  return {
    tag: 'button', role: null,
    attrTokens: ['type=submit', 'aria-label=提交订单', 'id=pay-now'],
    textTokens: ['提交', '交订', '订单', 'submit'],
    skeleton: ['body', 'div', 'main', 'form'],
    rect: { x: 0.2, y: 0.3, w: 0.1, h: 0.05 },
    textLength: 4,
    ...overrides
  };
}

const PAGE = { origin: 'https://example.test', pathname: '/orders/new' };

test('anchor tools are registered, indexed and routed from plain language', () => {
  const anchor = TOOLS.find(entry => entry.name === 'browser_anchor');
  const write = TOOLS.find(entry => entry.name === 'browser_anchor_write');
  assert.ok(anchor, 'browser_anchor missing from the tool catalogue');
  assert.ok(write, 'browser_anchor_write missing from the tool catalogue');
  assert.equal(anchor.annotations?.readOnlyHint, true, 'locate and list are read-only');
  assert.equal(write.annotations?.readOnlyHint, false, 'save and delete change local state');
  assert.deepEqual(anchor.inputSchema.required, ['action']);
  assert.ok(anchor.inputSchema.properties.tabId, 'locate binds to one tab');
  assert.deepEqual(anchor.inputSchema.properties.action.enum, ['locate', 'list', 'extract', 'candidates']);
  assert.deepEqual(write.inputSchema.properties.action.enum, ['save', 'delete']);

  const readGroup = TOOL_GROUPS.find(group => group.id === 'read');
  assert.ok(readGroup.tools.includes('browser_anchor'));
  assert.ok(readGroup.tools.includes('browser_anchor_write'));
  assert.ok(TOOL_ALIASES.read.includes('锚点'));
  assert.ok(groupsForGoal('网站改版后锚点失效').some(group => group.id === 'read'));

  const guide = capabilityGuide({ goal: '网站改版后选择器失效，按钮找不到了' });
  assert.equal(guide.primary.intent, 'anchor-relocation');
  assert.equal(guide.focusRequired, false);
  assert.ok(guide.primary.tools.includes('browser_anchor_write'));
  assert.ok(guide.fallbacks.includes('browser_locate'));

  const markdown = capabilityGuide({ goal: '把网页导出成 markdown' });
  assert.equal(markdown.primary.intent, 'markdown-page-text');
  assert.ok(markdown.primary.tools.includes('browser_read'));
});

test('anchor schemas refuse shapes the implementation cannot honour', () => {
  assert.doesNotThrow(() => validateCall('browser_anchor', { action: 'list' }));
  assert.doesNotThrow(() => validateCall('browser_anchor', { action: 'locate', tabId: 1, name: 'submit-order', maxCandidates: 40 }));
  assert.doesNotThrow(() => validateCall('browser_anchor', { action: 'candidates', tabId: 1, tag: 'button', maxCandidates: 200 }));
  assert.doesNotThrow(() => validateCall('browser_anchor_write', { action: 'save', tabId: 1, ref: 'a:1@frame1063', name: 'pay.now_2' }));
  assert.throws(() => validateCall('browser_anchor', {}), /Missing argument: action/);
  assert.throws(() => validateCall('browser_anchor', { action: 'relocate' }), /Invalid action/);
  assert.throws(() => validateCall('browser_anchor', { action: 'list', name: 'bad name' }), /Invalid name/);
  assert.throws(() => validateCall('browser_anchor', { action: 'list', name: 'x'.repeat(65) }), /Invalid name/);
  assert.throws(() => validateCall('browser_anchor', { action: 'candidates', tag: 'Button' }), /Invalid tag/);
  assert.throws(() => validateCall('browser_anchor', { action: 'candidates', maxCandidates: 0 }), /Invalid maxCandidates/);
  assert.throws(() => validateCall('browser_anchor_write', { action: 'remove', name: 'x' }), /Invalid action/);
  assert.throws(() => validateCall('browser_anchor', { action: 'locate', anchor: 'x' }), /Unknown argument: anchor/);
  assert.ok(new RegExp(ANCHOR_NAME_PATTERN).test('submit-order'));
  assert.ok(!new RegExp(ANCHOR_NAME_PATTERN).test('-starts-with-dash'));
});

test('the store writes only salted hashes, a page key and structural facts', () => {
  const file = tempStore();
  const store = openAnchorStore(file);
  const saved = store.save('pay-now', { ...PAGE, feature: rawFeature() });
  assert.equal(saved.saved, true);
  assert.equal(saved.entry.tag, 'button');
  assert.equal(saved.entry.pageKey.length, 16);
  for (const hash of saved.entry.attrHashes) assert.match(hash, /^[0-9a-f]{16}$/);
  for (const hash of saved.entry.textHashes) assert.match(hash, /^[0-9a-f]{16}$/);
  assert.deepEqual(saved.entry.skeleton, ['body', 'div', 'main', 'form'], 'ancestor tags are structural, not content');
  assert.equal(saved.entry.useCount, 0);

  const onDisk = readFileSync(file, 'utf8');
  assert.match(onDisk, /"salt": "[0-9a-f]{32}"/);
  assert.doesNotMatch(onDisk, /提交/, 'page text never reaches the file');
  assert.doesNotMatch(onDisk, /example\.test/, 'the origin never reaches the file');
  assert.doesNotMatch(onDisk, /aria-label/, 'attribute values never reach the file');
  assert.doesNotMatch(onDisk, /https?:\/\//, 'no URL survives, the page is a keyed hash only');

  const loaded = store.get('pay-now');
  assert.equal(loaded.entry.name, 'pay-now');
  assert.equal(loaded.entry.pageKey, pageKey(store.salt(), PAGE.origin, PAGE.pathname));
  assert.notEqual(pageKey(store.salt(), PAGE.origin, '/orders/other'), loaded.entry.pageKey);
  assert.equal(tokenHash(store.salt(), 'page\nhttps://example.test/orders/new'), loaded.entry.pageKey);

  const listed = store.list();
  assert.equal(listed.anchors.length, 1);
  assert.equal(listed.anchors[0].pageScope, loaded.entry.pageKey.slice(0, 8));
  assert.equal(listed.anchors[0].useCount, 0);

  assert.equal(store.recordUse('pay-now'), true);
  assert.equal(store.get('pay-now').entry.useCount, 1);
  assert.match(store.get('pay-now').entry.lastUsedAt, /^\d{4}-\d{2}-\d{2}T/);

  assert.equal(store.remove('pay-now').removed, true);
  assert.equal(store.get('pay-now').entry, null);
  assert.equal(store.remove('pay-now').reason, 'anchor_not_saved');
});

test('an unreadable anchors file degrades to unavailable and is never overwritten', async () => {
  const file = tempStore();
  writeFileSync(file, '{ this is not json');
  const store = openAnchorStore(file);
  const state = store.status();
  assert.equal(state.available, false);
  assert.equal(state.reason, 'anchors_file_corrupt');

  const reply = await anchorCall({ args: { action: 'list' }, storeFile: file, callTool: async () => { throw new Error('no browser allowed'); } });
  assert.equal(reply.status, 'unavailable');
  assert.equal(reply.retryable, false);
  assert.match(reply.recommendedNextAction, /anchors\.json/);
  assert.equal(readFileSync(file, 'utf8'), '{ this is not json', 'an unreadable file is reported, not replaced');
});

test('scoring is deterministic, named and bound to the documented thresholds', () => {
  const salt = 'a'.repeat(32);
  const stored = hashFeature(salt, rawFeature());
  const same = hashFeature(salt, rawFeature());
  const exact = scoreAnchor(stored, same);
  assert.equal(exact.score, 1);
  assert.equal(exact.basis.attr, 1);
  assert.equal(exact.basis.text, 1);
  assert.deepEqual(exact.basis.weights, { attr: 0.4, text: 0.35, skeleton: 0.1, geometry: 0.15 });

  const different = scoreAnchor(stored, hashFeature(salt, rawFeature({
    attrTokens: ['type=reset'], textTokens: ['取消'], skeleton: ['body', 'aside'], rect: { x: 0.9, y: 0.9, w: 0.02, h: 0.02 }
  })));
  assert.ok(different.score < 0.2, 'a candidate from another part of the page scores near zero');
  assert.deepEqual(different, scoreAnchor(stored, hashFeature(salt, rawFeature({
    attrTokens: ['type=reset'], textTokens: ['取消'], skeleton: ['body', 'aside'], rect: { x: 0.9, y: 0.9, w: 0.02, h: 0.02 }
  }))), 'the same inputs always produce the same points');

  // A wrapper added above the element shifts indexes but not the chain nearest
  // the element, which is why the skeleton compares from the end.
  const wrapper = scoreAnchor(stored, hashFeature(salt, rawFeature({ skeleton: ['app', 'body', 'div', 'main', 'form'] })));
  assert.equal(wrapper.basis.skeleton, 0.8);

  // Hashes from a different salt never match: the salt is the store identity.
  const otherSalt = scoreAnchor(stored, hashFeature('b'.repeat(32), rawFeature()));
  assert.ok(otherSalt.score < 0.6, 'a foreign-salt candidate is not found');
});

test('save extracts through the page, hashes, and returns no raw tokens', async () => {
  const file = tempStore();
  const calls = [];
  const callTool = async (name, args) => {
    calls.push({ name, args });
    assert.equal(name, 'browser_anchor');
    assert.equal(args.action, 'extract');
    return { status: 'success', action: 'extract', page: PAGE, feature: rawFeature() };
  };
  const reply = await anchorCall({ args: { action: 'save', tabId: 7, ref: 'a:12', name: 'pay-now' }, storeFile: file, callTool });
  assert.equal(reply.status, 'success');
  assert.equal(reply.saved, true);
  assert.equal(reply.tag, 'button');
  assert.match(reply.pageScope, /^[0-9a-f]{8}$/);
  assert.deepEqual(reply.feature, { attrTokens: 3, textTokens: 4, skeleton: 4, textLength: 4 });
  assert.equal(JSON.stringify(reply).includes('提交'), false, 'the reply must not echo raw text tokens');
  assert.equal(JSON.stringify(reply).includes('example.test'), false, 'the reply exposes the page only as a hash prefix');
  assert.equal(calls[0].args.agent, undefined, 'the server closure adds routing, not the coordinator');

  const failed = await anchorCall({ args: { action: 'save', tabId: 7, ref: 'a:12', name: 'pay-now' }, storeFile: tempStore(), callTool: async () => ({ status: 'failed', reason: 'stale_ref', message: 'Stale element reference' }) });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.reason, 'anchor_extract_failed');
  assert.equal(failed.retryable, true);

  const denied = await anchorCall({ args: { action: 'save', tabId: 7, ref: 'a:12' }, storeFile: file, callTool });
  assert.equal(denied.status, 'denied');
  assert.equal(denied.reason, 'invalid_anchor_name');
});

test('locate ranks candidates, honours coverage, and never claims absence from a truncated scan', async () => {
  const file = tempStore();
  const store = openAnchorStore(file);
  store.save('pay-now', { ...PAGE, feature: rawFeature() });
  const run = candidates => anchorCall({
    args: { action: 'locate', tabId: 7, name: 'pay-now' }, storeFile: file,
    callTool: async (name, args) => {
      assert.equal(name, 'browser_anchor');
      assert.equal(args.action, 'candidates');
      assert.equal(args.tag, 'button', 'the scan is prefiltered to the stored tag');
      return { status: 'success', action: 'candidates', page: PAGE, candidates, coverage: candidates.coverage };
    }
  });
  const candidate = (ref, feature) => ({ ref, tag: 'button', role: null, label: '提交订单', rect: { left: 10, top: 20, width: 80, height: 30 }, feature });

  const found = await run(Object.assign([candidate('s:1', rawFeature())], { coverage: { complete: true, scanned: 9, matched: 1 } }));
  assert.equal(found.status, 'found');
  assert.equal(found.selection.ref, 's:1');
  assert.equal(found.selection.score, 1);
  assert.equal(found.selection.basis.attr, 1);
  // A different store instance persists the use count; read it back from disk.
  assert.equal(openAnchorStore(file).get('pay-now').entry.useCount, 1, 'a found match is recorded as a use');

  const ambiguous = await run(Object.assign([candidate('s:1', rawFeature()), candidate('s:2', rawFeature())], { coverage: { complete: true, scanned: 9, matched: 2 } }));
  assert.equal(ambiguous.status, 'ambiguous', 'two equally good candidates have no clear margin');
  assert.equal(ambiguous.selection, undefined);

  const weak = rawFeature({ attrTokens: ['type=reset'], textTokens: ['取消'], skeleton: ['body', 'aside'], rect: { x: 0.9, y: 0.9, w: 0.01, h: 0.01 } });
  const gone = await run(Object.assign([candidate('s:1', weak)], { coverage: { complete: true, scanned: 9, matched: 1 } }));
  assert.equal(gone.status, 'not_found');
  assert.match(gone.recommendedNextAction, /completed/);

  const truncated = await run(Object.assign([candidate('s:1', weak)], { coverage: { complete: false, scanned: 120, matched: 120, capped: true } }));
  assert.equal(truncated.status, 'partial', 'a truncated scan cannot prove absence');
  assert.match(truncated.recommendedNextAction, /truncated/);

  const mismatched = await anchorCall({
    args: { action: 'locate', tabId: 7, name: 'pay-now' }, storeFile: file,
    callTool: async () => ({ status: 'success', page: { origin: 'https://example.test', pathname: '/somewhere/else' }, candidates: [], coverage: { complete: true, matched: 0 } })
  });
  assert.equal(mismatched.status, 'page_mismatch');
  assert.match(mismatched.recommendedNextAction, /different origin\+path/);

  const missing = await anchorCall({ args: { action: 'locate', tabId: 7, name: 'never-saved' }, storeFile: file, callTool: async () => { throw new Error('must not reach the page'); } });
  assert.equal(missing.status, 'not_found');
  assert.equal(missing.reason, 'anchor_not_saved');
});

test('list and delete answer from disk without a browser', async () => {
  const file = tempStore();
  const callTool = async () => { throw new Error('no browser may be contacted'); };
  const empty = await anchorCall({ args: { action: 'list' }, storeFile: file, callTool });
  assert.equal(empty.status, 'success');
  assert.equal(empty.count, 0);
  assert.match(empty.recommendedNextAction, /No anchors are saved/);

  openAnchorStore(file).save('pay-now', { ...PAGE, feature: rawFeature() });
  const listed = await anchorCall({ args: { action: 'list' }, storeFile: file, callTool });
  assert.equal(listed.count, 1);
  assert.equal(listed.anchors[0].name, 'pay-now');

  const deleted = await anchorCall({ args: { action: 'delete', name: 'pay-now' }, storeFile: file, callTool });
  assert.equal(deleted.status, 'success');
  assert.equal(deleted.removed, true);
  const again = await anchorCall({ args: { action: 'delete', name: 'pay-now' }, storeFile: file, callTool });
  assert.equal(again.status, 'not_found');
  assert.equal(again.reason, 'anchor_not_saved');
});

test('the page and worker halves are wired exactly once and never expose stored hashes', () => {
  assert.match(page, /if \(name === 'browser_anchor'\) \{/);
  assert.match(page, /const anchorAttrTokens = el =>/);
  assert.match(page, /const anchorTokens = value =>/);
  assert.match(page, /textTokens: anchorTokens\(text\)/);
  assert.match(page, /rect: anchorRect\(el\)/);
  assert.match(page, /if \(args\.action === 'extract'\)/);
  assert.match(page, /state\?\.refs\.get\(bareRef\(args\.ref\)\)/, 'extract resolves refs the same way every other op does');
  assert.match(page, /if \(args\.action === 'candidates'\)/);
  assert.match(page, /document\.querySelectorAll\(tag \|\| 'body \*'\)/, 'candidates are prefiltered to the stored tag');
  assert.match(page, /coverage: \{ complete: !capped && !scanTruncated/, 'the scan reports its own truncation');
  assert.match(page, /rememberState\(\{ snapshot, url: location\.href, refs: new Map\(\) \}, false\)/, 'candidate refs must not replace the last-read snapshot');
  assert.match(page, /page: pageIdentity/, 'the page reports origin+pathname so the service hashes the real page');

  const whitelist = worker.slice(worker.indexOf("['browser_read', 'browser_at'"), worker.indexOf('Unknown command'));
  assert.match(whitelist, /'browser_anchor'/, 'the worker whitelist routes the op');

  assert.match(server, /import \{ anchorCall \} from '\.\/anchor-tool\.js';/);
  assert.match(server, /name === 'browser_anchor' && \['locate', 'list'\]\.includes\(args\.action\)/);
  assert.match(server, /name === 'browser_anchor_write' && \['save', 'delete'\]\.includes\(args\.action\)/);
  assert.match(server, /anchorStoreFile = join\(stateDir, 'anchors\.json'\)/);
  // The internal actions must fall through to the worker instead of recursing.
  assert.doesNotMatch(server, /action === 'extract'/);
});
