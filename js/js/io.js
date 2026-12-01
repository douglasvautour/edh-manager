// Import / export of collections and deck lists.
import { D, getPrint, addFetchedCard, defaultPrintForOracle, setName } from './cards.js';
import { state as user, STATUS_LABEL, saveExtra } from './store.js';

const API = 'https://api.scryfall.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const LANGS = {
  english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt',
  'portuguese (brazil)': 'pt', japanese: 'ja', korean: 'ko', russian: 'ru',
  'chinese simplified': 'zhs', 'simplified chinese': 'zhs', 'chinese traditional': 'zht', 'traditional chinese': 'zht',
  hebrew: 'he', latin: 'la', 'ancient greek': 'grc', arabic: 'ar', sanskrit: 'sa', phyrexian: 'ph',
};
export const LANG_NAMES = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ja: 'Japanese', ko: 'Korean', ru: 'Russian', zhs: 'Chinese (Simplified)', zht: 'Chinese (Traditional)', he: 'Hebrew', la: 'Latin', grc: 'Ancient Greek', ar: 'Arabic', sa: 'Sanskrit', ph: 'Phyrexian' };
function langCode(v) {
  if (!v) return '';
  const s = String(v).trim().toLowerCase();
  if (LANG_NAMES[s]) return s;
  return LANGS[s] || '';
}

// ---- Text lists: "1 Sol Ring (C21) 263", "1x Sol Ring", "Sol Ring" ----
const LINE_RE = /^(?:(\d+)\s*x?\s+)?(.+?)(?:\s+\(([A-Za-z0-9_]+)\)(?:\s+([^\s[*#]+))?)?((?:\s+\*[A-Za-z]+\*)*)(?:\s+\[([^\]]*)\])?(?:\s+#.*)?\s*$/;
export function parseList(text) {
  const out = [];
  let section = 'main';
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.replace(/^\/\/\s*/, '').replace(/:$/, '').toLowerCase();
    if (/^(commanders?|command zone)$/.test(head)) { section = 'commander'; continue; }
    if (/^(deck|main ?deck|mainboard|main|cards?|companion)$/.test(head)) { section = 'main'; continue; }
    if (/^(sideboard|maybeboard|considering|tokens?)$/.test(head)) { section = 'skip'; continue; }
    if (line.startsWith('//') || line.startsWith('#')) continue;
    if (section === 'skip') continue;
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const tags = (m[6] || '').toLowerCase();
    out.push({
      q: m[1] ? parseInt(m[1], 10) : 1,
      name: m[2].trim(),
      set: m[3] ? m[3].toLowerCase() : '',
      cn: m[4] || '',
      lang: '',
      section: tags.includes('commander') ? 'commander' : section,
      line,
    });
  }
  return out;
}

// ---- CSV (Moxfield, Archidekt, ManaBox, Deckbox, our own export) ----
function splitCSV(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t'
    : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(c => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some(c => c.trim())) rows.push(row);
  return rows;
}
export function looksLikeCSV(text) {
  const first = (text.split(/\r?\n/, 1)[0] || '').toLowerCase();
  return /(^|[,;\t"])\s*"?(name|card name|card)"?\s*([,;\t"]|$)/.test(first) && /[,;\t]/.test(first);
}
export function parseCSV(text) {
  const rows = splitCSV(text);
  if (rows.length < 2) return [];
  const hdr = rows[0].map(s => s.trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = hdr.indexOf(n); if (i >= 0) return i; } return -1; };
  const iId = col('scryfall id', 'scryfall_id', 'scryfallid');
  const iName = col('name', 'card name', 'card');
  const iSet = col('set code', 'edition code', 'set', 'edition', 'setcode');
  const iCn = col('collector number', 'collector_number', 'card number', 'number', 'cn');
  const iLang = col('language', 'language code', 'lang');
  const iWish = col('wish list', 'wishlist', 'wish');
  const iQty = col('count', 'quantity', 'qty');
  const iStatus = col('status');
  return rows.slice(1).map(r => {
    const g = i => (i >= 0 && r[i] != null ? r[i].trim() : '');
    let set = g(iSet).toLowerCase();
    if (set.length > 6) set = ''; // a set name rather than a code
    return {
      id: g(iId), name: g(iName), set, cn: g(iCn), lang: langCode(g(iLang)),
      q: parseInt(g(iQty), 10) || 1, status: g(iStatus).toLowerCase(), section: 'main',
      wish: /^(true|yes|1)$/i.test(g(iWish)),
      line: [g(iName), g(iSet).toUpperCase(), g(iCn)].filter(Boolean).join(' · '),
    };
  }).filter(e => e.id || e.name);
}

export function parseAny(text) { return looksLikeCSV(text) ? parseCSV(text) : parseList(text); }

// ---- Resolving entries to printings ----
async function apiCard(path) {
  await sleep(110);
  const r = await fetch(API + path, { headers: { Accept: 'application/json' } });
  if (!r.ok) return null;
  return r.json();
}

// Kinds of Scryfall objects EDH Manager doesn't track (they can't go in a deck).
function skipKind(c) {
  if (!c) return null;
  if (c.layout === 'emblem' || /\bEmblem\b/.test(c.type_line || '')) return 'Emblem';
  if (c.layout === 'token' || c.layout === 'double_faced_token' || c.set_type === 'token') return 'Token';
  if (c.layout === 'art_series') return 'Art card';
  if (c.digital) return 'Digital-only card';
  return 'Not a playable card';
}

// Returns { found: [{p, e}], missing: [e], skipped: [{e, kind}], suspects: [print], fetched }
export async function resolveEntries(entries, onProgress) {
  const found = [], missing = [], skipped = [], suspects = [];
  let fetched = 0;
  if (!user.extra.skipped) user.extra.skipped = {};
  const known = user.extra.skipped; // Scryfall id -> kind, so re-imports don't look them up again
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let p = null, skip = null;
    try {
      if (e.id) {
        p = D.byId.get(e.id) || null;
        if (!p && known[e.id]) skip = known[e.id];
        if (!p && !skip) {
          const c = await apiCard('/cards/' + encodeURIComponent(e.id));
          if (c) {
            p = addFetchedCard(c);
            if (p) fetched++;
            else { skip = skipKind(c); known[e.id] = skip; saveExtra(); }
          }
        }
      }
      if (!p && !skip && e.set && e.cn) {
        const lang = e.lang && e.lang !== 'en' ? e.lang : 'en';
        p = D.byKey.get(`${e.set}|${e.cn}|${lang}`) || null;
        if (!p && lang !== 'en') {
          const c = await apiCard(`/cards/${encodeURIComponent(e.set)}/${encodeURIComponent(e.cn)}/${lang}`);
          if (c) { p = addFetchedCard(c); if (p) fetched++; else skip = skipKind(c); }
        }
        if (!p && !skip && lang !== 'en') p = D.byKey.get(`${e.set}|${e.cn}|en`) || null;
      }
      // Only fall back to the name when the line gives no exact printing,
      // so a token named like a real card never marks that real card.
      if (!p && !skip && e.name && !(e.set && e.cn) && !e.id) {
        const oi = D.byName.get(e.name.toLowerCase());
        if (oi !== undefined) p = defaultPrintForOracle(oi, e.set) || defaultPrintForOracle(oi);
      }
      // What the earlier version of the importer would have wrongly matched for this skipped row
      if (skip && e.name) {
        const oi = D.byName.get(e.name.toLowerCase());
        const wrong = oi !== undefined ? (defaultPrintForOracle(oi, e.set) || defaultPrintForOracle(oi)) : null;
        if (wrong) suspects.push(wrong);
      }
    } catch (err) { console.warn('Resolve failed', e, err); }
    if (p) found.push({ p, e });
    else if (skip) skipped.push({ e, kind: skip });
    else missing.push(e);
    if (onProgress && i % 25 === 0) onProgress(i + 1, entries.length);
  }
  return { found, missing, skipped, suspects, fetched };
}

// ---- Exports ----
function csvCell(v) { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }

export function collectionCSV(statuses = ['c', 'w']) {
  const lines = [['Count', 'Name', 'Set code', 'Set name', 'Collector number', 'Language', 'Rarity', 'Status', 'Scryfall ID'].join(',')];
  const rows = [];
  for (const [id, s] of user.collection) {
    if (!statuses.includes(s)) continue;
    const p = getPrint(id);
    if (!p) continue;
    rows.push(p);
  }
  rows.sort((a, b) => a.s < b.s ? -1 : a.s > b.s ? 1 : a.cnN - b.cnN);
  for (const p of rows) lines.push([1, p.O.n, p.s, setName(p.s), p.cn, p.l || 'en', p.r, STATUS_LABEL[user.collection.get(p.id)], p.id].map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

export function collectionText(statuses = ['c']) {
  const out = [];
  for (const [id, s] of user.collection) {
    if (!statuses.includes(s)) continue;
    const p = getPrint(id);
    if (p) out.push(`1 ${p.O.n} (${p.s.toUpperCase()}) ${p.cn}`);
  }
  return out.sort().join('\n') + '\n';
}

export function deckText(deck) {
  const line = (q, p) => p.generic ? `${q} ${p.O.n}` : `${q} ${p.O.n} (${p.s.toUpperCase()}) ${p.cn}`;
  const out = [];
  if (deck.cmd.length) { out.push('Commander'); for (const id of deck.cmd) { const p = getPrint(id); if (p) out.push(line(1, p)); } out.push(''); }
  out.push('Deck');
  const cards = deck.cards.map(c => ({ c, p: getPrint(c.id) })).filter(x => x.p).sort((a, b) => a.p.O.nl < b.p.O.nl ? -1 : 1);
  for (const { c, p } of cards) out.push(line(c.q, p));
  return out.join('\n') + '\n';
}

export function backupJSON() {
  return JSON.stringify({
    app: 'EDH Manager', version: 1, exported: new Date().toISOString(),
    collection: Object.fromEntries(user.collection), decks: user.decks, extra: user.extra, settings: user.settings, games: user.games,
  });
}
