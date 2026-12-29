// 0.54.0 regression: browser_upload_verified advertised ref/selector/inputIndex
// in its schema, but the unconditional ref gate in page.js turned every
// ref-less target into `stale_ref generation=unknown`. This suite runs the real
// serialised pageOperation in a vm with a hidden file input — the exact shape
// that used to be unreachable — and proves both ref-less target modes dispatch
// once and pass through the same verification wrapper as the ref path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { pageOperation } from '../extension/page.js';

const bytes = Buffer.from('resume-bytes');
const payload = {
  data: bytes.toString('base64'), size: bytes.length,
  fileName: 'resume.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  mimeSource: 'extension', sha256: 'a'.repeat(64), uploadMaxBytes: 16 * 1024 * 1024
};

function fixture(options = {}) {
  const makeInput = () => {
    const input = {
      tagName: 'INPUT', type: 'file', disabled: false, isConnected: true,
      files: null, value: '',
      getAttribute: () => null,
      matches: () => false,
      closest: () => null,
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
      dispatchEvent(event) {
        if (options.clearOnChange && event?.type === 'change') input.files = null;
        return true;
      }
    };
    return input;
  };
  // display:none antd-style input: empty getClientRects(), so no ref can be
  // handed out and the visible() guard would reject it on the ref path.
  const input = makeInput();
  const second = makeInput();
  const bySelector = new Map([['#resume-upload', [input]], ['.ambiguous', [input, second]]]);
  const document = {
    querySelectorAll: sel => {
      if (sel === 'input[type=file]') return [input];
      return bySelector.get(sel) ?? [];
    },
    addEventListener() {}, removeEventListener() {},
    get visibilityState() { return 'visible'; }, hasFocus: () => true,
    body: {}, documentElement: {}
  };
  class HtmlInputFake {}
  Object.defineProperty(HtmlInputFake, Symbol.hasInstance, { value: node => node?.tagName === 'INPUT' });
  const context = vm.createContext({
    location: { href: 'https://jobs.example.test/apply', protocol: 'https:', origin: 'https://jobs.example.test' },
    innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0,
    document, crypto: { randomUUID }, Map, Set, Date, Math, JSON,
    HTMLInputElement: HtmlInputFake, HTMLAnchorElement: class {}, HTMLButtonElement: class {},
    HTMLTextAreaElement: class {}, HTMLSelectElement: class {},
    Event: class Event { constructor(type, opts) { this.type = type; this.bubbles = !!opts?.bubbles; } },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} takeRecords() { return []; } },
    DataTransfer: class DataTransfer {
      constructor() { this.files = null; const owner = this; this.items = { add(file) { owner.files = { 0: file, length: 1 }; } }; }
    },
    File: class File { constructor(parts, name, opts) { this.name = name; this.size = parts[0].length; this.type = opts?.type; } },
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    getComputedStyle: () => ({ visibility: 'visible', display: 'block' }),
    performance: { now: () => Date.now() }, setTimeout, clearTimeout
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run, input, document, context };
}

const expect = { fileNameAppears: 'resume.docx' };

test('browser_upload_verified resolves a hidden file input by selector and verifies', async () => {
  const { run, input } = fixture();
  const result = await run('browser_upload_verified', { ...payload, selector: '#resume-upload', expect }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.selected.selected, true, JSON.stringify(result));
  assert.equal(result.selected.targetSource, 'selector');
  assert.equal(result.selected.fileName, 'resume.docx');
  assert.ok(result.verification, 'a verified write must carry an independent observation');
  assert.ok(['success', 'uncertain', 'failed'].includes(result.status), JSON.stringify(result));
  assert.equal(input.files.length, 1);
});

test('browser_upload_verified resolves a hidden file input by inputIndex and verifies', async () => {
  const { run, input } = fixture();
  const result = await run('browser_upload_verified', { ...payload, inputIndex: 0, expect }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.selected.selected, true, JSON.stringify(result));
  assert.equal(result.selected.targetSource, 'inputIndex');
  assert.equal(result.selected.fileName, 'resume.docx');
  assert.ok(result.verification, 'a verified write must carry an independent observation');
  assert.equal(input.files.length, 1);
});

test('an ambiguous selector is refused rather than guessed, even for verified', async () => {
  const { run } = fixture();
  const result = await run('browser_upload_verified', { ...payload, selector: '.ambiguous', expect }, [], true);
  assert.match(result.__aibError || '', /matched 2 file inputs; expected exactly one/, JSON.stringify(result));
});

test('a bad inputIndex is refused instead of silently choosing another input', async () => {
  const { run } = fixture();
  const result = await run('browser_upload_verified', { ...payload, inputIndex: 9, expect }, [], true);
  assert.match(result.__aibError || '', /No file input at index 9/, JSON.stringify(result));
});

test('the ref gate still rejects a stale ref (regression guard for the original path)', async () => {
  const { run } = fixture();
  const result = await run('browser_upload_verified', { ...payload, ref: 'nope:0', expect }, [], true);
  assert.match(result.__aibError || '', /stale_ref/);
});

test('browser_upload_verified accepts a ref to a hidden file input, not only selector/inputIndex', async () => {
  // The visibility guard exempted only the diagnostic name `browser_upload`.
  // A read that minted a ref for a display:none input left the caller with a
  // target that only the non-verified variant could use, contradicting the
  // advertised ref/selector/inputIndex contract.
  const { run, input, context } = fixture();
  const snapshot = 'seeded';
  const state = {
    snapshot,
    url: 'https://jobs.example.test/apply',
    refs: new Map([['seeded:1', { el: input, fingerprint: JSON.stringify(['INPUT', null, '', null, null]) }]])
  };
  context.__aiBrowserBridgeSnapshots = new Map([[snapshot, state]]);
  context.__aiBrowserBridge = state;
  const result = await run('browser_upload_verified', { ...payload, ref: 'seeded:1', expect }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.selected.selected, true, JSON.stringify(result));
  assert.equal(result.selected.targetSource, 'ref');
  assert.equal(result.selected.fileName, 'resume.docx');
  assert.equal(input.files.length, 1);
});

test('a widget that clears its file input inside the change handler still reports the file as selected', async () => {
  const { run, input } = fixture({ clearOnChange: true });
  const result = await run('browser_upload_verified', { ...payload, selector: '#resume-upload', expect }, [], true);
  assert.equal(result.__aibError, undefined, JSON.stringify(result));
  assert.equal(result.selected.selected, true, JSON.stringify(result));
  assert.equal(result.selected.fileName, 'resume.docx');
  assert.equal(result.selected.size, bytes.length);
  assert.equal(result.selected.inputClearedAfterDispatch, true);
  assert.equal(result.selected.postDispatchFiles, 0);
  assert.equal(input.files, null);
});
