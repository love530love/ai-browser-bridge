// A navigation started by a click or an eval commits a little after the old
// document's verification throws: chrome.tabs.url can still hold the old page
// for a few hundred milliseconds. One immediate compare therefore reported
// "uncertain" for a navigation that had in fact succeeded, and the caller had
// to spend another browser_tabs round trip to find out where it was (CNIPA
// 2026-12-18 field report, section 5). This helper gives the commit one
// bounded settle window and returns the URL the tab ended up on.

export const NAV_SETTLE_MS = 400;

export function urlAfterSettle({
  urlBefore = null,
  readUrl,
  subscribe = null,
  tabId = null,
  waitMs = NAV_SETTLE_MS,
  until = null,
  schedule = setTimeout,
  cancelSchedule = clearTimeout
} = {}) {
  const read = () => Promise.resolve().then(readUrl).then(
    value => (typeof value === 'string' && value ? value : null),
    () => null
  );
  const done = url => (typeof until === 'function'
    ? Boolean(url && until(url))
    : Boolean(url && url !== urlBefore));
  const result = (url, settled, startedAt) => ({
    url,
    changed: Boolean(urlBefore && url && url !== urlBefore),
    settled,
    waitedMs: Date.now() - startedAt
  });
  return (async () => {
    const startedAt = Date.now();
    const initial = await read();
    if (done(initial)) return result(initial, true, startedAt);
    if (typeof subscribe !== 'function' || !(waitMs > 0)) return result(initial, false, startedAt);
    let final = initial;
    let unsubscribe = null;
    await new Promise(resolve => {
      let finished = false;
      let timer = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timer !== null) cancelSchedule(timer);
        try { if (typeof unsubscribe === 'function') unsubscribe(); } catch { /* listener already gone */ }
        resolve();
      };
      timer = schedule(finish, waitMs);
      try {
        unsubscribe = subscribe((changedTabId, changeInfo) => {
          if (tabId !== null && changedTabId !== tabId) return;
          const info = changeInfo || {};
          const relevant = typeof info.url === 'string' || info.status === 'loading' || info.status === 'complete' || Object.keys(info).length === 0;
          if (!relevant) return;
          Promise.resolve().then(read).then(url => {
            if (url) final = url;
            if (done(final)) finish();
          });
        });
      } catch {
        finish();
      }
    });
    const last = await read();
    if (last) final = last;
    return result(final, true, startedAt);
  })();
}
