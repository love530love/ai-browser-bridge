// Saved page anchors: an element identity that survives a re-render.
//
// Privacy tier P spells out what may reach the disk and nothing else: a
// random per-store salt, HMAC-SHA256 token hashes computed under that salt (16
// hex chars each), a page key derived the same way from origin+pathname, and
// structural facts a page cannot be reconstructed from - the element tag, the
// ancestor tag chain and a normalized rect. No page text, labels, attribute
// values, URLs, origins or refs are stored in readable form. The salt lives in
// the same file because matching needs it; it never leaves this host.
//
// Anchors live in .local/anchors.json, deliberately separate from bridge.db:
// the local SQLite ledger is documented as holding no page content at all, and
// an anchor file that stores only hashes keeps that contract easy to audit.
// The store degrades to available:false on an unreadable file instead of
// overwriting anchors it could not parse.

import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const ANCHOR_HASH_LENGTH = 16;
export const ANCHOR_VERSION = 1;
export const ANCHOR_FOUND_THRESHOLD = 0.6;
export const ANCHOR_AMBIGUOUS_THRESHOLD = 0.45;
export const ANCHOR_MARGIN = 0.1;

export const ANCHOR_NAME_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$';
export const validAnchorName = name =>
  typeof name === 'string' && new RegExp(ANCHOR_NAME_PATTERN).test(name);

export const tokenHash = (salt, token) =>
  createHmac('sha256', salt).update(String(token)).digest('hex').slice(0, ANCHOR_HASH_LENGTH);

export const pageKey = (salt, origin, pathname) =>
  tokenHash(salt, `page\n${String(origin ?? '')}${String(pathname ?? '')}`);

const normalizeRect = rect => {
  const clamp = value => Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * 1000) / 1000;
  if (!rect || typeof rect !== 'object') return { x: 0, y: 0, w: 0, h: 0 };
  return { x: clamp(rect.x), y: clamp(rect.y), w: clamp(rect.w), h: clamp(rect.h) };
};

// Raw tokens arrive from the page and are hashed here, where the salt lives.
// The raw form never touches disk or a log line.
export function hashFeature(salt, feature = {}) {
  const hashes = values => [...new Set((Array.isArray(values) ? values : []).map(value => tokenHash(salt, String(value))))].sort();
  return {
    tag: String(feature.tag ?? '').slice(0, 40),
    role: feature.role ? String(feature.role).slice(0, 80) : null,
    attrHashes: hashes(feature.attrTokens),
    textHashes: hashes(feature.textTokens),
    skeleton: (Array.isArray(feature.skeleton) ? feature.skeleton : []).slice(-8).map(tag => String(tag).slice(0, 40)),
    rect: normalizeRect(feature.rect),
    textLength: Number.isFinite(feature.textLength) ? Math.max(0, Math.min(10000, feature.textLength)) : 0
  };
}

const jaccard = (a = [], b = []) => {
  const left = new Set(a);
  const right = new Set(b);
  if (!left.size && !right.size) return 0;
  let intersection = 0;
  for (const value of left) if (right.has(value)) intersection++;
  return intersection / (left.size + right.size - intersection);
};

// Ancestors are compared from the element upward: a rebuilt page often adds a
// wrapper at the top, which shifts an index-based comparison but not the chain
// nearest the element.
const skeletonScore = (a = [], b = []) => {
  const length = Math.max(a.length, b.length);
  if (!length) return 0;
  let same = 0;
  for (let i = 1; i <= Math.min(a.length, b.length); i++) {
    if (a[a.length - i] === b[b.length - i]) same++;
    else break;
  }
  return same / length;
};

const geometryScore = (a, b) => {
  const center = rect => [rect.x + rect.w / 2, rect.y + rect.h / 2];
  const [ax, ay] = center(a);
  const [bx, by] = center(b);
  const distance = Math.min(1, Math.hypot(ax - bx, ay - by) / Math.SQRT2);
  const sizeDelta = Math.min(1, (Math.abs(a.w - b.w) + Math.abs(a.h - b.h)) / 2);
  return 0.7 * (1 - distance) + 0.3 * (1 - sizeDelta);
};

// Deterministic points from named facts, the same shape browser_locate uses:
// no model, no probability. Both sides are salted hashes, so the comparison
// never sees plaintext.
export function scoreAnchor(stored, candidate) {
  const attr = jaccard(stored.attrHashes, candidate.attrHashes);
  const text = jaccard(stored.textHashes, candidate.textHashes);
  const skeleton = skeletonScore(stored.skeleton, candidate.skeleton);
  const geometry = geometryScore(normalizeRect(stored.rect), normalizeRect(candidate.rect));
  const score = Math.round((attr * 0.4 + text * 0.35 + skeleton * 0.1 + geometry * 0.15) * 1000) / 1000;
  return {
    score,
    basis: {
      attr: Math.round(attr * 1000) / 1000,
      text: Math.round(text * 1000) / 1000,
      skeleton: Math.round(skeleton * 1000) / 1000,
      geometry: Math.round(geometry * 1000) / 1000,
      weights: { attr: 0.4, text: 0.35, skeleton: 0.1, geometry: 0.15 }
    }
  };
}

const now = () => new Date().toISOString();

const loadFile = file => {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { available: true, data: null };
    return { available: false, reason: 'anchors_file_unreadable', detail: error?.code ?? String(error?.message ?? error) };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version === 1 && typeof parsed.salt === 'string' && parsed.salt.length >= 16
      && parsed.anchors && typeof parsed.anchors === 'object' && !Array.isArray(parsed.anchors)) {
      return { available: true, data: parsed };
    }
    return { available: false, reason: 'anchors_file_unrecognized', detail: 'expected version 1, salt and anchors' };
  } catch {
    return { available: false, reason: 'anchors_file_corrupt', detail: 'not valid JSON' };
  }
};

export function openAnchorStore(file) {
  let loaded = null;
  const load = () => {
    loaded ??= loadFile(file);
    if (loaded.available && !loaded.data) {
      loaded.data = { version: ANCHOR_VERSION, salt: randomBytes(16).toString('hex'), anchors: {} };
    }
    return loaded;
  };
  const persist = data => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  };
  const status = () => {
    const current = load();
    return {
      available: current.available,
      ...(current.available ? { anchorCount: Object.keys(current.data.anchors).length } : { reason: current.reason, detail: current.detail }),
      file
    };
  };
  return {
    file,
    status,
    salt: () => load().data?.salt ?? null,
    save(name, { origin, pathname, feature }) {
      const current = load();
      if (!current.available) return { saved: false, reason: current.reason };
      const data = current.data;
      const hashed = hashFeature(data.salt, feature);
      const existing = data.anchors[name];
      const entry = {
        ...hashed,
        pageKey: pageKey(data.salt, origin, pathname),
        createdAt: existing?.createdAt ?? now(),
        updatedAt: now(),
        useCount: existing?.useCount ?? 0,
        lastUsedAt: existing?.lastUsedAt ?? null
      };
      data.anchors[name] = entry;
      persist(data);
      return { saved: true, entry };
    },
    get(name) {
      const current = load();
      if (!current.available) return { available: false, reason: current.reason };
      const entry = current.data.anchors[name];
      return { available: true, entry: entry ? { name, ...entry } : null };
    },
    list() {
      const current = load();
      if (!current.available) return { available: false, reason: current.reason, anchors: [] };
      const anchors = Object.entries(current.data.anchors).map(([name, entry]) => ({
        name,
        tag: entry.tag,
        pageScope: String(entry.pageKey ?? '').slice(0, 8),
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        useCount: entry.useCount ?? 0,
        lastUsedAt: entry.lastUsedAt ?? null
      }));
      anchors.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.name.localeCompare(b.name));
      return { available: true, anchors };
    },
    remove(name) {
      const current = load();
      if (!current.available) return { removed: false, reason: current.reason };
      if (!Object.hasOwn(current.data.anchors, name)) return { removed: false, reason: 'anchor_not_saved' };
      delete current.data.anchors[name];
      persist(current.data);
      return { removed: true };
    },
    recordUse(name) {
      const current = load();
      if (!current.available) return false;
      const entry = current.data.anchors[name];
      if (!entry) return false;
      entry.useCount = (entry.useCount ?? 0) + 1;
      entry.lastUsedAt = now();
      persist(current.data);
      return true;
    }
  };
}
