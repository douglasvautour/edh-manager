// User data: collection statuses, decks, extra (foreign) printings, settings, undo history.
import * as idb from './idb.js';

export const state = {
  collection: new Map(), // print id -> 'c' (collection) | 'w' (wishlist)
  decks: [],             // { id, name, cmd: [printId], cards: [{ id, q }], created, updated }
  extra: { oracles: [], prints: [] }, // printings fetched one at a time (other languages)
  settings: {},
  history: [],           // newest first, max 10
  game: null,            // the game in progress (life counter)
  games: [],             // finished games saved to decks
};

const HISTORY_MAX = 10;
const listeners = new Set();
export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(detail) { for (const fn of [...listeners]) { try { fn(detail); } catch (e) { console.error(e); } } }

export async function loadUserState() {
  const [col, decks, extra, settings, history, game, games] = await idb.getMany(
    ['user:collection', 'user:decks', 'user:extra', 'user:settings', 'user:history', 'user:game', 'user:games']);
  state.collection = new Map(Object.entries(col || {}));
  state.decks = decks || [];
  state.extra = extra || { oracles: [], prints: [] };
  state.settings = settings || {};
  state.history = history || [];
  state.game = game || null;
  state.games = games || [];
}

const dirty = new Set();
let saveTimer = null;
export function markDirty(...keys) {
  keys.forEach(k => dirty.add(k));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
export async function flush() {
  clearTimeout(saveTimer);
  if (!dirty.size) return;
  const out = {};
  for (const k of dirty) {
    if (k === 'collection') out['user:collection'] = Object.fromEntries(state.collection);
    else out['user:' + k] = state[k];
  }
  dirty.clear();
  try { await idb.putMany(out); } catch (e) { console.error('Save failed', e); }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush);
}

// ---- Undoable actions ----
// scope: { ids: [printIds] } and/or { decks: [deckIds] } or { all: true }
// opts.coalesce: a key; repeated actions with the same key within 8s merge into one undo step.
export function act(label, scope, fn, opts = {}) {
  const top = state.history[0];
  const merge = opts.coalesce && top && top.key === opts.coalesce && Date.now() - top.time < 8000;
  if (merge) {
    // Extend the earlier snapshot with anything it didn't cover yet.
    const b = top.before;
    if (scope.ids && b.col) scope.ids.forEach(id => { if (!(id in b.col)) b.col[id] = state.collection.get(id) || null; });
    if (scope.decks && b.decks) scope.decks.forEach(id => { if (!(id in b.decks)) b.decks[id] = deckJSON(id); });
    fn();
    top.time = Date.now();
    top.label = label;
  } else {
    const before = {};
    if (scope.all) before.all = {
      col: Object.fromEntries(state.collection),
      decks: JSON.stringify(state.decks),
    };
    else {
      if (scope.ids) { before.col = {}; scope.ids.forEach(id => { before.col[id] = state.collection.get(id) || null; }); }
      if (scope.decks) {
        before.decks = {};
        scope.decks.forEach(id => { before.decks[id] = deckJSON(id); });
        before.order = state.decks.map(d => d.id);
      }
    }
    fn();
    state.history.unshift({ label, time: Date.now(), before, key: opts.coalesce || null });
    if (state.history.length > HISTORY_MAX) state.history.length = HISTORY_MAX;
  }
  markDirty('collection', 'decks', 'history');
  emit({ type: 'change', label, kind: opts.kind || null });
}

function deckJSON(id) {
  const d = state.decks.find(x => x.id === id);
  return d ? JSON.stringify(d) : null;
}

export function undo() {
  const h = state.history.shift();
  if (!h) return null;
  const b = h.before;
  if (b.all) {
    state.collection = new Map(Object.entries(b.all.col));
    state.decks = JSON.parse(b.all.decks);
  } else {
    if (b.col) for (const [id, v] of Object.entries(b.col)) {
      if (v) state.collection.set(id, v); else state.collection.delete(id);
    }
    if (b.decks) {
      for (const [id, json] of Object.entries(b.decks)) {
        const i = state.decks.findIndex(d => d.id === id);
        if (json === null) { if (i >= 0) state.decks.splice(i, 1); }
        else if (i >= 0) state.decks[i] = JSON.parse(json);
        else state.decks.push(JSON.parse(json));
      }
      if (b.order) {
        const pos = new Map(b.order.map((id, i) => [id, i]));
        state.decks.sort((a, c) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(c.id) ? pos.get(c.id) : 1e9));
      }
    }
  }
  markDirty('collection', 'decks', 'history');
  emit({ type: 'change', undo: true, label: h.label });
  return h.label;
}

// ---- Collection ----
export const STATUS_LABEL = { c: 'Collection', w: 'Wishlist', n: 'None' };
export function getStatus(id) { return state.collection.get(id) || 'n'; }
export function setStatusRaw(id, s) { if (s === 'c' || s === 'w') state.collection.set(id, s); else state.collection.delete(id); }
export function setStatus(id, s, name) {
  if (getStatus(id) === s) return;
  act(`${name || 'Card'} → ${STATUS_LABEL[s]}`, { ids: [id] }, () => setStatusRaw(id, s), { kind: 'status' });
}
export function nextStatus(s) { return s === 'n' ? 'c' : s === 'c' ? 'w' : 'n'; }

// ---- Decks ----
export function getDeck(id) { return state.decks.find(d => d.id === id) || null; }
export function newDeckId() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

export function saveSettings() { markDirty('settings'); }
export function saveExtra() { markDirty('extra'); }
