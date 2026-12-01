// Web Worker: downloads Scryfall's "Default Cards" bulk file (every English printing),
// streams and trims it, then stores the compact result in IndexedDB.
import { convertCard, DATA_VERSION } from './convert.js';
import * as idb from './idb.js';

const API = 'https://api.scryfall.com';
const HEADERS = { Accept: 'application/json' };
const CHUNK = 20000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let lastPost = 0;
function progress(stage, fraction, text, force) {
  const now = Date.now();
  if (!force && now - lastPost < 150) return;
  lastPost = now;
  self.postMessage({ type: 'progress', stage, fraction, text });
}

// Incremental parser for a top-level JSON array of objects.
async function streamObjects(response, onObject, onBytes) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let pos = 0, depth = 0, inStr = false, esc = false, start = -1, bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    buf += decoder.decode(value, { stream: true });
    const len = buf.length;
    let i = pos;
    for (; i < len; i++) {
      const ch = buf.charCodeAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (ch === 92) esc = true;
        else if (ch === 34) inStr = false;
        continue;
      }
      if (ch === 34) inStr = true;
      else if (ch === 123) { if (depth === 1) start = i; depth++; }
      else if (ch === 125) {
        depth--;
        if (depth === 1 && start >= 0) { onObject(JSON.parse(buf.slice(start, i + 1))); start = -1; }
      }
      else if (ch === 91) depth++;
      else if (ch === 93) depth--;
    }
    if (start >= 0) { buf = buf.slice(start); pos = i - start; start = 0; }
    else { buf = ''; pos = 0; }
    onBytes(bytes);
  }
}

class Collector {
  constructor() { this.oracles = []; this.oIndex = new Map(); this.prints = []; this.sets = new Map(); }
  add(card) {
    const r = convertCard(card);
    if (!r) return;
    let oi = this.oIndex.get(r.o.id);
    if (oi === undefined) { oi = this.oracles.length; this.oracles.push(r.o); this.oIndex.set(r.o.id, oi); }
    r.p.o = oi;
    this.prints.push(r.p);
    const s = this.sets.get(r.set.code);
    if (!s) this.sets.set(r.set.code, r.set);
    else if (r.set.d && (!s.d || r.set.d < s.d)) s.d = r.set.d;
  }
}

async function fetchJSON(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error('Scryfall returned ' + res.status + ' for ' + url);
  return res.json();
}

async function downloadBulk(col, dev) {
  let url, size;
  if (dev) { url = dev.bulkUrl; size = dev.size || 0; }
  else {
    const list = await fetchJSON(API + '/bulk-data');
    const item = list.data.find(d => d.type === 'default_cards');
    if (!item) throw new Error('Could not find the Default Cards file on Scryfall.');
    url = item.download_uri; size = item.size;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('Download failed (' + res.status + ')');
  let n = 0;
  await streamObjects(res, obj => { col.add(obj); n++; }, bytes => {
    const mb = (bytes / 1048576).toFixed(0);
    progress('download', size ? Math.min(0.99, bytes / size) : 0, `Downloading card data… ${mb} MB · ${n.toLocaleString()} cards`);
  });
}

// Fallback when the bulk file can't be fetched: page through the search API (slower).
async function downloadViaSearch(col) {
  let url = API + '/cards/search?q=' + encodeURIComponent('game:paper') + '&unique=prints&include_extras=true&include_variations=true&order=set';
  let total = 0, n = 0;
  while (url) {
    const j = await fetchJSON(url);
    total = j.total_cards || total;
    j.data.forEach(c => { col.add(c); n++; });
    progress('download', total ? n / total : 0, `Downloading card data (slow mode)… ${n.toLocaleString()} of ${total.toLocaleString()}`, true);
    url = j.has_more ? j.next_page : null;
    await sleep(550);
  }
}

async function fetchCommanderIds() {
  const ids = new Set();
  let url = API + '/cards/search?q=' + encodeURIComponent('is:commander') + '&unique=cards';
  while (url) {
    const j = await fetchJSON(url);
    j.data.forEach(c => ids.add(c.oracle_id || (c.card_faces && c.card_faces[0].oracle_id)));
    progress('commanders', 0, `Checking which cards can be commanders… ${ids.size.toLocaleString()}`, true);
    url = j.has_more ? j.next_page : null;
    await sleep(550);
  }
  return ids;
}

async function run(msg) {
  const dev = msg.dev || null;
  const col = new Collector();
  let mode = 'bulk';
  progress('download', 0, 'Contacting Scryfall…', true);
  try {
    await downloadBulk(col, dev);
  } catch (e) {
    if (dev) throw e;
    console.warn('Bulk download failed, using search API', e);
    mode = 'search';
    col.oracles.length = 0; col.prints.length = 0; col.oIndex.clear(); col.sets.clear();
    await downloadViaSearch(col);
  }
  if (!col.prints.length) throw new Error('No cards were downloaded.');

  let cmdSource = 'local';
  if (!dev) {
    try {
      const ids = await fetchCommanderIds();
      if (ids.size > 500) {
        for (const o of col.oracles) o.cmd = !o.xo && ids.has(o.id) ? 1 : 0;
        cmdSource = 'scryfall';
      }
    } catch (e) { console.warn('Commander list failed, using local rule', e); }
  }

  progress('save', 0.99, 'Saving to your device…', true);
  const entries = {
    'data:oracles': JSON.stringify(col.oracles),
    'data:sets': JSON.stringify([...col.sets.values()].map(s => [s.code, s.n, s.d, s.t])),
  };
  const chunks = Math.ceil(col.prints.length / CHUNK);
  for (let i = 0; i < chunks; i++) entries['data:prints:' + i] = JSON.stringify(col.prints.slice(i * CHUNK, (i + 1) * CHUNK));
  const oldKeys = (await idb.keys()).filter(k => typeof k === 'string' && k.startsWith('data:prints:'));
  entries['data:meta'] = {
    updated: new Date().toISOString(),
    prints: col.prints.length,
    oracles: col.oracles.length,
    chunks, cmdSource, mode, version: DATA_VERSION,
  };
  await idb.putMany(entries, oldKeys);
  self.postMessage({ type: 'done', prints: col.prints.length });
}

self.onmessage = e => {
  if (e.data && e.data.type === 'download') {
    run(e.data).catch(err => self.postMessage({ type: 'error', message: String(err && err.message || err) }));
  }
};
