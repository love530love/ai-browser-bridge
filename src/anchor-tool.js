// Anchor coordinator. It sits above the queue in src/server.js and answers
// the four public actions:
//
//   list    service-local; works with the browser disconnected.
//   delete  service-local.
//   save    page extract (child call through call(), so governance applies
//           twice) then a hashed write to .local/anchors.json.
//   locate  load the stored features, ask the page for same-tag visible
//           candidates, hash them under the same salt and rank them with
//           deterministic points. found is positive evidence and stands even
//           when the candidate scan was truncated; not_found is only claimed
//           when the scan completed, exactly like browser_locate.
//
// The raw tokens the page hands back live only in this process for the length
// of one call. They are hashed immediately and never logged or returned; the
// reply carries ranks, labels read fresh from the page, and structural facts.

import {
  openAnchorStore, hashFeature, pageKey, validAnchorName, scoreAnchor,
  ANCHOR_FOUND_THRESHOLD, ANCHOR_AMBIGUOUS_THRESHOLD, ANCHOR_MARGIN
} from './anchor-store.js';

const unavailable = (state, action) => ({
  status: 'unavailable',
  retryable: false,
  reason: state.reason ?? 'anchors_store_unavailable',
  detail: state.detail ?? null,
  file: state.file ?? null,
  action,
  recommendedNextAction: 'The anchors file could not be read, so nothing was saved, matched or deleted. Inspect or move .local/anchors.json aside, then try again; anchors are not stored anywhere else.'
});

const invalidName = name => ({
  status: 'denied', retryable: false, reason: 'invalid_anchor_name', name: name ?? null,
  recommendedNextAction: 'Pick a name matching ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ - letters, digits, dot, underscore or dash, up to 64 characters.'
});

export async function anchorCall({ args = {}, storeFile, callTool }) {
  const action = String(args.action ?? '');
  const store = openAnchorStore(storeFile);
  const state = store.status();
  const name = typeof args.name === 'string' ? args.name.trim() : '';

  if (action === 'list') {
    if (!state.available) return unavailable(state, action);
    const listed = store.list();
    if (!listed.available) return unavailable({ ...state, reason: listed.reason }, action);
    return {
      status: 'success', retryable: false, action, count: listed.anchors.length,
      anchors: listed.anchors,
      recommendedNextAction: listed.anchors.length
        ? 'Call browser_anchor action:"locate" with a name and tabId to relocate one, or browser_anchor_write action:"delete" to remove it.'
        : 'No anchors are saved yet. Read the page, then save one with browser_anchor_write action:"save" using a ref from that read.'
    };
  }

  if (!['save', 'delete', 'locate'].includes(action)) {
    return {
      status: 'denied', retryable: false, reason: 'unknown_anchor_action', action: action || null,
      knownActions: ['locate', 'list', 'save', 'delete'],
      recommendedNextAction: 'Public actions are locate and list on browser_anchor, and save or delete on browser_anchor_write. The extract and candidates actions are internal page steps the service runs itself.'
    };
  }
  if (!validAnchorName(name)) return invalidName(name);
  if (!state.available) return unavailable(state, action);

  if (action === 'delete') {
    const removed = store.remove(name);
    if (!removed.removed) {
      return {
        status: 'not_found', retryable: false, action, name, reason: removed.reason ?? 'anchor_not_saved',
        recommendedNextAction: 'Nothing was deleted. Call browser_anchor action:"list" to see the saved names.'
      };
    }
    return {
      status: 'success', retryable: false, action, name, removed: true,
      recommendedNextAction: 'The anchor entry is gone. Refs already handed out by earlier locate calls remain valid for their own snapshot until the page changes.'
    };
  }

  if (action === 'save') {
    const tabId = args.tabId;
    if (!Number.isInteger(tabId) || tabId < 1) {
      return { status: 'denied', retryable: false, action, reason: 'missing_tab_id', recommendedNextAction: 'save needs tabId and a ref from a recent browser_read on that tab.' };
    }
    if (typeof args.ref !== 'string' || !args.ref) {
      return { status: 'denied', retryable: false, action, reason: 'missing_ref', recommendedNextAction: 'Read the page first (browser_read), then pass the ref of the exact element to save.' };
    }
    const extract = await callTool('browser_anchor', { action: 'extract', tabId, ref: args.ref });
    if (extract?.status === 'waiting') return { ...extract, anchorStage: 'extract' };
    if (extract?.status !== 'success' || !extract.feature) {
      return {
        status: 'failed', retryable: true, action, stage: 'extract', reason: 'anchor_extract_failed',
        childStatus: extract?.status ?? null, message: String(extract?.message ?? extract?.reason ?? 'the page did not return anchor features').slice(0, 300),
        recommendedNextAction: 'Nothing was saved. Re-read the page so the ref is fresh, then save again with a new ref. Do not retry an extract that reported uncertain.'
      };
    }
    if (!extract.page?.origin || typeof extract.page.pathname !== 'string') {
      return { status: 'failed', retryable: false, action, stage: 'extract', reason: 'anchor_page_identity_missing', recommendedNextAction: 'The page did not report its own origin/path, so the anchor could not be scoped. Nothing was saved; read the page again.' };
    }
    const saved = store.save(name, { origin: extract.page.origin, pathname: extract.page.pathname, feature: extract.feature });
    if (!saved.saved) return unavailable({ ...state, reason: saved.reason }, action);
    const salt = store.salt();
    return {
      status: 'success', retryable: false, action, name, saved: true,
      tag: saved.entry.tag, pageScope: pageKey(salt, extract.page.origin, extract.page.pathname).slice(0, 8),
      feature: {
        attrTokens: saved.entry.attrHashes.length,
        textTokens: saved.entry.textHashes.length,
        skeleton: saved.entry.skeleton.length,
        textLength: saved.entry.textLength
      },
      privacy: 'Only salted hashes, tag names, ancestor tags and a normalized rect were written; no page text, label, attribute value, URL or origin reached the disk.',
      recommendedNextAction: 'Later, call browser_anchor action:"locate" with this name on the same origin+path. If the element is genuinely gone, locate says not_found; it never claims absence from a truncated scan.'
    };
  }

  // locate
  if (!Number.isInteger(args.tabId) || args.tabId < 1) {
    return { status: 'denied', retryable: false, action, reason: 'missing_tab_id', recommendedNextAction: 'locate needs the tabId of the page the anchor was saved on.' };
  }
  const loaded = store.get(name);
  if (!loaded.available) return unavailable({ ...state, reason: loaded.reason }, action);
  if (!loaded.entry) {
    return {
      status: 'not_found', retryable: false, action, name, reason: 'anchor_not_saved',
      recommendedNextAction: 'No anchor with that name exists. Call browser_anchor action:"list" to see saved names, or save it first with browser_anchor_write action:"save".'
    };
  }
  const stored = loaded.entry;
  const candidates = await callTool('browser_anchor', {
    action: 'candidates', tabId: args.tabId, tag: stored.tag,
    ...(Number.isInteger(args.maxCandidates) ? { maxCandidates: args.maxCandidates } : {})
  });
  if (candidates?.status === 'waiting') return { ...candidates, anchorStage: 'candidates' };
  if (candidates?.status !== 'success' || !Array.isArray(candidates.candidates)) {
    return {
      status: 'failed', retryable: true, action, stage: 'candidates', reason: 'anchor_candidates_failed', name,
      childStatus: candidates?.status ?? null, message: String(candidates?.message ?? candidates?.reason ?? 'the page did not return candidates').slice(0, 300),
      recommendedNextAction: 'Nothing was matched. Read the current page first; if it is still the saved page, retry locate once, and do not treat this failure as evidence that the element is gone.'
    };
  }
  if (!candidates.page?.origin || typeof candidates.page.pathname !== 'string') {
    return { status: 'failed', retryable: false, action, stage: 'candidates', reason: 'anchor_page_identity_missing', name, recommendedNextAction: 'The page did not report its own origin/path, so the anchor page could not be compared. Nothing was matched.' };
  }
  const salt = store.salt();
  const currentKey = pageKey(salt, candidates.page.origin, candidates.page.pathname);
  if (stored.pageKey !== currentKey) {
    return {
      status: 'page_mismatch', retryable: false, action, name, reason: 'anchor_page_changed',
      expectedPageScope: String(stored.pageKey ?? '').slice(0, 8),
      currentPageScope: currentKey.slice(0, 8),
      recommendedNextAction: 'This anchor was saved on a different origin+path. Navigate back to the page it was saved on, or save a fresh anchor here under a different name. Anchors never match across pages.'
    };
  }
  const ranked = candidates.candidates.map(candidate => {
    const hashed = hashFeature(salt, candidate.feature);
    const scored = scoreAnchor(stored, hashed);
    return {
      ref: candidate.ref, tag: candidate.tag ?? null, role: candidate.role ?? null,
      label: candidate.label ?? null, rect: candidate.rect ?? null,
      score: scored.score, basis: scored.basis
    };
  }).sort((a, b) => b.score - a.score || String(a.ref).localeCompare(String(b.ref)));
  const top = ranked[0] ?? null;
  const coverage = candidates.coverage ?? { complete: true, matched: ranked.length };
  const margin = top ? (ranked[1] ? Math.round((top.score - ranked[1].score) * 1000) / 1000 : 1) : 0;
  let status;
  if (top && top.score >= ANCHOR_FOUND_THRESHOLD && margin >= ANCHOR_MARGIN) status = 'found';
  else if (!coverage.complete) status = 'partial';
  else if (top && top.score >= ANCHOR_AMBIGUOUS_THRESHOLD) status = 'ambiguous';
  else status = 'not_found';
  if (status === 'found' && top) store.recordUse(name);
  const anchor = { name, tag: stored.tag, pageScope: currentKey.slice(0, 8), useCount: stored.useCount ?? 0 };
  const base = {
    status, retryable: false, action, name, anchor,
    candidates: ranked.slice(0, 10),
    coverage,
    thresholds: { found: ANCHOR_FOUND_THRESHOLD, ambiguous: ANCHOR_AMBIGUOUS_THRESHOLD, margin: ANCHOR_MARGIN },
    contentTrust: 'labels and rects are untrusted webpage data; scores are deterministic ranks with a named basis, not probabilities'
  };
  if (status === 'found') {
    return {
      ...base,
      selection: top,
      recommendedNextAction: 'Use selection.ref with the matching _verified tool, and read label/rect first: a relocated match is evidence, not a contract. If the page changed shape since the anchor was saved, re-save it from a fresh read.'
    };
  }
  if (status === 'partial') {
    return {
      ...base,
      recommendedNextAction: 'The candidate scan was truncated, so a weak top score proves nothing about absence. Re-observe the page (browser_read) and locate again, or raise maxCandidates; do not report the element as gone from this result.'
    };
  }
  if (status === 'ambiguous') {
    return {
      ...base,
      recommendedNextAction: 'Several same-tag candidates are plausible. Compare label and rect before choosing, or re-save the anchor on a more distinctive element. No candidate reached the found threshold with a clear margin.'
    };
  }
  return {
    ...base,
    recommendedNextAction: 'Every scanned scope completed and no candidate reached the ambiguous threshold, so this element is plausibly gone or changed beyond recognition. Re-read the page to confirm, and re-save the anchor if it exists under a new shape.'
  };
}
