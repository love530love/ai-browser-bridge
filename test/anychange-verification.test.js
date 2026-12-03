// 0.57.1 regression: an expectation made only of `anyChange` could never
// succeed. evaluateSimpleExpectation returns specified:false when no static
// condition exists, and the anyChange block then ANDed the change with that
// false pre-state. Field symptom: a verified click observed a real change
// (verification.change.changed:true) yet still reported uncertain/no_change,
// because verification could not produce status "success".
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { pageOperation } from '../extension/page.js';

function fixture(startUrl = 'https://fixture.test/start') {
  const location = { href: startUrl, protocol: 'https:', origin: 'https://fixture.test' };
  const document = {
    body: { innerText: '' },
    documentElement: {},
    getElementsByTagName: () => ({ length: 5 }),
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}
  };
  const context = vm.createContext({
    location, innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0,
    document, crypto: { randomUUID }, Map, Set, Date, Math, JSON,
    performance: { now: () => 0 },
    HTMLInputElement: class {}, HTMLAnchorElement: class {}, HTMLButtonElement: class {},
    HTMLTextAreaElement: class {}, HTMLSelectElement: class {},
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    setTimeout, clearTimeout
  });
  const run = vm.runInContext(`(${pageOperation.toString()})`, context);
  return { run, location };
}

async function baselineFor(run) {
  const pre = await run('browser_expect', { expect: { anyChange: true }, wantBaseline: true }, [], true);
  assert.equal(pre.satisfied, false, 'anyChange has no reference point before dispatch');
  assert.equal(pre.specified, true, 'anyChange is still a specified condition');
  assert.ok(pre.changeBaseline, 'the worker needs the pre-dispatch baseline');
  return pre.changeBaseline;
}

test('an anyChange-only expectation succeeds once the page actually changed', async () => {
  const { run, location } = fixture();
  const changeBaseline = await baselineFor(run);
  location.href = 'https://fixture.test/after';
  const result = await run('browser_expect_verify', { expect: { anyChange: true }, changeBaseline, timeoutMs: 50 }, [], true);
  assert.equal(result.status, 'success', JSON.stringify(result));
  assert.equal(result.checks.anyChange, true, JSON.stringify(result));
  assert.ok(result.change.changes.includes('url'), JSON.stringify(result.change));
});

test('an anyChange-only expectation still fails when nothing changed', async () => {
  const { run } = fixture();
  const changeBaseline = await baselineFor(run);
  const result = await run('browser_expect_verify', { expect: { anyChange: true }, changeBaseline, timeoutMs: 40 }, [], true);
  assert.equal(result.status, 'failed', JSON.stringify(result));
  assert.equal(result.checks.anyChange, false, JSON.stringify(result));
  assert.equal(result.change.changes.length, 0, JSON.stringify(result.change));
});

test('a static condition next to anyChange still gates the result', async () => {
  const { run, location } = fixture();
  const changeBaseline = await baselineFor(run);
  location.href = 'https://fixture.test/other';
  const failed = await run('browser_expect_verify', { expect: { urlContains: '/done', anyChange: true }, changeBaseline, timeoutMs: 40 }, [], true);
  assert.equal(failed.status, 'failed', JSON.stringify(failed));
  assert.equal(failed.checks.urlContains, false, JSON.stringify(failed));
  assert.equal(failed.checks.anyChange, true, JSON.stringify(failed));

  const second = fixture();
  const base = await baselineFor(second.run);
  second.location.href = 'https://fixture.test/done';
  const success = await second.run('browser_expect_verify', { expect: { urlContains: '/done', anyChange: true }, changeBaseline: base, timeoutMs: 50 }, [], true);
  assert.equal(success.status, 'success', JSON.stringify(success));
  assert.equal(success.checks.urlContains, true, JSON.stringify(success));
  assert.equal(success.checks.anyChange, true, JSON.stringify(success));
});
