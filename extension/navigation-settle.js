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

// A same-URL reload replaces the document without changing the URL, so URL
// comparison alone cannot see it. This tracker collects the document lifecycle
// events chrome.webNavigation and chrome.tabs deliver for one tab while a
// command is in flight and answers whether a document commit/completion was
// observed and when. Listener wiring stays with the caller: this module is pure
// state so it can be asserted without Chrome. (CNIPA wcjs field report P3-1: a
// verified eval that calls location.reload() always came back uncertain.)
export function createDocumentNavigationTracker({ tabId = null, subscribe = null, now = Date.now } = {}) {
  const events = [];
  let committedEvent = null;
  let completedEvent = null;
  let stopped = false;
  const record = entry => {
    if (stopped || !entry || typeof entry !== 'object') return;
    if (tabId !== null && entry.tabId !== undefined && entry.tabId !== tabId) return;
    const kind = entry.kind === 'committed' || entry.kind === 'completed' || entry.kind === 'loading' ? entry.kind : 'loading';
    const normalized = {
      kind,
      tabId: tabId ?? entry.tabId ?? null,
      frameId: Number.isInteger(entry.frameId) ? entry.frameId : null,
      url: typeof entry.url === 'string' && entry.url ? entry.url : null,
      transitionType: typeof entry.transitionType === 'string' ? entry.transitionType : null,
      at: now()
    };
    events.push(normalized);
    if (events.length > 200) events.shift();
    if (kind === 'committed') committedEvent = normalized;
    if (kind === 'completed') completedEvent = normalized;
  };
  let unsubscribe = null;
  if (typeof subscribe === 'function') {
    try { unsubscribe = subscribe(record); } catch { unsubscribe = null; }
  }
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { if (typeof unsubscribe === 'function') unsubscribe(); } catch { /* listener already gone */ }
  };
  const observed = () => Boolean(committedEvent || completedEvent || events.some(item => item.kind === 'loading' && item.url));
  return {
    record,
    stop,
    events: () => events.slice(),
    committed: () => committedEvent,
    completed: () => completedEvent,
    completeAt: () => (completedEvent ? completedEvent.at : null),
    observed,
    get stopped() { return stopped; }
  };
}
