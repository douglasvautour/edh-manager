// In-memory card index: loading, searching, filtering, sorting, deck rules.
import * as idb from './idb.js';
import { state as user, getStatus, saveExtra } from './store.js';
import { convertCard } from './convert.js';

export const D = {
  O: [], P: [], byId: new Map(), byOid: new Map(), byName: new Map(), byKey: new Map(),
  sets: new Map(), setTotals: new Map(), meta: null, orders: {}, subtypes: [],
};

export const COLORS = ['W', 'U', 'B', 'R', 'G'];
const BIT = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
export function mask(str) { let m = 0; for (const ch of str || '') m |= BIT[ch] || 0; return m; }
export function maskToStr(m) { return COLORS.filter(c => m & BIT[c]).join(''); }
const popcount = m => { let n = 0; while (m) { n += m & 1; m >>= 1; } return n; };

function prepOracle(o) {
  o.nl = o.n.toLowerCase();
  o.tl = o.t.toLowerCase();
  o.xl = o.x.toLowerCase();
  o.cm = mask(o.c);
  o.im = mask(o.ci);
  o.pmm = mask(o.pm);
  o.front = o.fs ? o.fs[0].t : o.t;
  o.isLand = /\bLand\b/.test(o.front);
  o.ck = colorKey(o);
  return o;
}

// White, blue, black, red, green, multicolour, colourless, lands.
function colorKey(o) {
  if (o.isLand) return 700;
  const m = o.cm;
  if (!m) return 600;
  const n = popcount(m);
  if (n === 1) return [1, 2, 4, 8, 16].indexOf(m);
  return 500 + n * 32 + m;
}

function cnNumber(cn) { const m = /\d+/.exec(cn || ''); return m ? parseInt(m[0], 10) : 0; }

function prepPrint(p) {
  p.O = D.O[p.o];
  p.cnN = cnNumber(p.cn);
  return p;
}

function indexPrint(p) {
  D.byId.set(p.id, p);
  D.byKey.set(`${p.s}|${p.cn}|${p.l || 'en'}`, p);
}

function indexOracleName(o, i) {
  if (o.xo) return; // tokens etc. never match a name in a list
  D.byName.set(o.nl, i);
  if (o.n.includes(' // ')) for (const part of o.n.split(' // ')) {
    const k = part.toLowerCase();
    if (!D.byName.has(k)) D.byName.set(k, i);
  }
}

export async function hasData() { return !!(await idb.get('data:meta')); }

export async function loadData() {
  const meta = await idb.get('data:meta');
  if (!meta) return false;
  const keys = ['data:oracles', 'data:sets'];
  for (let i = 0; i < meta.chunks; i++) keys.push('data:prints:' + i);
  const vals = await idb.getMany(keys);
  D.meta = meta;
  D.O = JSON.parse(vals[0]);
  D.sets = new Map(JSON.parse(vals[1]).map(([code, n, d, t]) => [code, { code, n, d, t }]));
  D.P = [];
  for (let i = 2; i < vals.length; i++) { const arr = JSON.parse(vals[i]); for (const p of arr) D.P.push(p); }
  D.byId.clear(); D.byOid.clear(); D.byName.clear(); D.byKey.clear(); D.setTotals.clear();
  D.O.forEach((o, i) => { prepOracle(o); D.byOid.set(o.id, i); indexOracleName(o, i); });
  for (const p of D.P) {
    prepPrint(p); indexPrint(p);
    D.setTotals.set(p.s, (D.setTotals.get(p.s) || 0) + 1);
  }
  // Printings fetched one at a time (other languages)
  for (const o of user.extra.oracles) if (!D.byOid.has(o.id)) { const i = D.O.length; D.O.push(prepOracle(o)); D.byOid.set(o.id, i); indexOracleName(o, i); }
  for (const p of user.extra.prints) {
    if (D.byId.has(p.id)) continue;
    p.o = D.byOid.get(p.oid);
    if (p.o === undefined) continue;
    prepPrint(p); indexPrint(p); D.P.push(p);
    if (!D.sets.has(p.s) && p.sn) D.sets.set(p.s, { code: p.s, n: p.sn, d: p.d, t: '' });
  }
  D.orders = {};
  buildSubtypes();
  return true;
}

function buildSubtypes() {
  const set = new Set();
  for (const o of D.O) {
    for (const face of (o.fs ? o.fs.map(f => f.t) : [o.t])) {
      if (!/\bCreature\b/.test(face)) continue;
      const i = face.indexOf('—');
      if (i < 0) continue;
      face.slice(i + 1).trim().split(/\s+/).forEach(s => s && set.add(s));
    }
  }
  D.subtypes = [...set].sort();
}

// Adds a card object fetched from the Scryfall API (e.g. a foreign printing).
export function addFetchedCard(card) {
  const r = convertCard(card);
  if (!r) return null;
  if (D.byId.has(r.p.id)) return D.byId.get(r.p.id);
  let oi = D.byOid.get(r.o.id);
  if (oi === undefined) {
    oi = D.O.length; D.O.push(prepOracle(r.o)); D.byOid.set(r.o.id, oi); indexOracleName(r.o, oi);
    user.extra.oracles.push(stripOracle(r.o));
  }
  const p = r.p;
  p.oid = r.o.id; p.sn = r.set.n;
  user.extra.prints.push({ ...p });
  p.o = oi;
  prepPrint(p); indexPrint(p); D.P.push(p);
  if (!D.sets.has(p.s)) D.sets.set(p.s, { code: p.s, n: r.set.n, d: r.set.d, t: r.set.t });
  D.orders = {};
  saveExtra();
  return p;
}
function stripOracle(o) {
  const c = { ...o };
  for (const k of ['nl', 'tl', 'xl', 'cm', 'im', 'pmm', 'front', 'isLand', 'ck']) delete c[k];
  return c;
}

// ---- Generic basic lands (deck-only, no set) ----
export const BASICS = [
  { name: 'Plains', c: 'W' }, { name: 'Island', c: 'U' }, { name: 'Swamp', c: 'B' },
  { name: 'Mountain', c: 'R' }, { name: 'Forest', c: 'G' }, { name: 'Wastes', c: '' },
];
const genericCache = new Map();
function genericBasic(name) {
  if (genericCache.has(name)) return genericCache.get(name);
  const oi = D.byName.get(name.toLowerCase());
  const b = BASICS.find(x => x.name === name);
  if (!b) return null;
  const O = oi !== undefined ? D.O[oi] : prepOracle({ id: 'basic-' + name, n: name, mc: '', mv: 0, t: 'Basic Land — ' + name, x: '', c: '', ci: b.c, pm: b.c || 'C', lg: 'legal', cmd: 0, bs: 1 });
  const p = { id: 'basic:' + name, generic: 1, O, s: '', cn: '', cnN: 0, r: 'c', d: '' };
  genericCache.set(name, p);
  return p;
}

export function getPrint(id) {
  if (!id) return null;
  if (id.startsWith('basic:')) return genericBasic(id.slice(6));
  return D.byId.get(id) || null;
}

// ---- Images & links ----
// Generic basic lands are pictured with their Unfinity full-art printing (when the card data has one).
const BASIC_ART_SET = 'unf';
function basicArt(p) {
  if (p.art !== undefined) return p.art;
  const oi = D.byName.get(p.O.n.toLowerCase());
  const prints = oi === undefined ? [] : printsOf(oi).filter(x => x.s === BASIC_ART_SET && !x.l && !x.ni);
  prints.sort((a, b) => a.cnN - b.cnN || (a.cn < b.cn ? -1 : 1));
  p.art = prints[0] || null;
  return p.art;
}
export function imageUrl(p, size = 'normal', back = false) {
  if (!p) return '';
  if (p.generic) { const a = basicArt(p); return a ? imageUrl(a, size, back) : ''; }
  if (p.ni) return '';
  const id = p.id;
  return `https://cards.scryfall.io/${size}/${back ? 'back' : 'front'}/${id[0]}/${id[1]}/${id}.jpg`;
}
export function gathererUrl(p) {
  if (p.g) return 'https://gatherer.wizards.com/' + p.g;
  return 'https://gatherer.wizards.com/Pages/Search/Default.aspx?name=' + encodeURIComponent('+[' + p.O.n.split(' // ')[0] + ']');
}
export function scryfallUrl(p) {
  return `https://scryfall.com/card/${p.s}/${encodeURIComponent(p.cn)}${p.l ? '/' + p.l : ''}`;
}
export function displayName(p) { return p.pn || p.O.n; }
export function setName(code) { const s = D.sets.get(code); return s ? s.n : (code || '').toUpperCase(); }

// ---- Mana cost parsing ----
const costCache = new Map();
export function parseCost(mc) {
  if (costCache.has(mc)) return costCache.get(mc);
  const r = { g: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0 };
  const re = /\{([^}]+)\}/g; let m;
  while ((m = re.exec(mc || ''))) {
    const s = m[1];
    if (/^\d+$/.test(s)) r.g += parseInt(s, 10);
    else if (s === 'X') r.X++;
    else for (const part of s.split('/')) if (part in r && part !== 'g') r[part]++;
  }
  costCache.set(mc, r);
  return r;
}

// ---- Filters ----
export function makeFilter() {
  return {
    name: '', text: '', types: [], typeMode: 'any', legendary: false, sub: '',
    sets: [], colors: [], colorMode: 'include', colorBasis: 'color', produced: [],
    cmdr: 'any', cost: { g: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0 }, costMode: 'atleast',
    mvMin: '', mvMax: '', rarity: [], status: [], kind: 'all',
  };
}
export const TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
export const RARITIES = [['c', 'Common'], ['u', 'Uncommon'], ['r', 'Rare'], ['m', 'Mythic'], ['s', 'Special'], ['b', 'Bonus']];
export const KIND_OPTS = [['all', 'Everything'], ['cards', 'Cards only'], ['extras', 'Tokens, emblems & art cards']];
export const STATUSES = [['c', 'Collection'], ['w', 'Wishlist'], ['n', 'None']];
export const COLOR_MODES = [['exact', 'Exactly'], ['include', 'Including'], ['atmost', 'At most'], ['exclude', 'Excluding']];
export const CMDR_OPTS = [['any', 'Any'], ['legal', 'Legal in Commander'], ['commander', 'Can be your commander'], ['notlegal', 'Not legal']];

export function costActive(cost) { return Object.values(cost).some(v => v > 0); }

function tokenize(q) {
  const out = []; const re = /"([^"]+)"|(\S+)/g; let m;
  while ((m = re.exec(q.toLowerCase()))) out.push(m[1] || m[2]);
  return out;
}

export function colorTest(M, sel, mode) {
  const s = mask(sel.filter(c => c !== 'C').join(''));
  const wantC = sel.includes('C');
  switch (mode) {
    case 'exact': return s ? M === s : M === 0;
    case 'include': return wantC && !s ? M === 0 : (M & s) === s;
    case 'atmost': return (M & ~s & 31) === 0;
    case 'exclude': return (M & s) === 0 && !(wantC && M === 0);
  }
  return true;
}

// Builds a test(print) -> boolean from a browser state { q, f } plus an optional locked test.
export function buildTest(st, locked) {
  const f = st.f;
  const tokens = tokenize(st.q || '');
  const name = f.name.trim().toLowerCase();
  const text = f.text.trim().toLowerCase();
  const sub = f.sub.trim().toLowerCase();
  const types = f.types;
  const setSel = f.sets.length ? new Set(f.sets) : null;
  const rar = f.rarity.length ? new Set(f.rarity) : null;
  const stat = f.status.length ? new Set(f.status) : null;
  const pm = mask(f.produced.join(''));
  const cost = costActive(f.cost) ? f.cost : null;
  const mvMin = f.mvMin === '' ? null : Number(f.mvMin);
  const mvMax = f.mvMax === '' ? null : Number(f.mvMax);
  const cache = new Int8Array(D.O.length + 16);

  const cardsOnly = st.cardsOnly || f.kind === 'cards';
  const extrasOnly = !st.cardsOnly && f.kind === 'extras';
  const oracleTest = o => {
    if (cardsOnly && o.xo) return false;
    if (extrasOnly && !o.xo) return false;
    for (const t of tokens) if (!o.nl.includes(t) && !o.tl.includes(t) && !o.xl.includes(t)) return false;
    if (name && !o.nl.includes(name)) return false;
    if (text && !o.xl.includes(text)) return false;
    if (types.length) {
      const hit = types.map(t => o.t.includes(t));
      if (f.typeMode === 'all' ? !hit.every(Boolean) : !hit.some(Boolean)) return false;
    }
    if (f.legendary && !/\bLegendary\b/.test(o.t)) return false;
    if (sub) {
      const faces = o.fs ? o.fs.map(x => x.t) : [o.t];
      const ok = faces.some(t => /\bCreature\b/.test(t) && t.includes('—') && t.slice(t.indexOf('—') + 1).toLowerCase().split(/\s+/).some(w => w.startsWith(sub)));
      if (!ok) return false;
    }
    if (f.colors.length && !colorTest(f.colorBasis === 'identity' ? o.im : o.cm, f.colors, f.colorMode)) return false;
    if (pm && !(o.pmm & pm)) return false;
    if (f.cmdr === 'legal' && o.lg !== 'legal') return false;
    if (f.cmdr === 'notlegal' && o.lg === 'legal') return false;
    if (f.cmdr === 'commander' && !o.cmd) return false;
    if (cost) {
      const c = parseCost(o.mc);
      for (const k in cost) {
        if (f.costMode === 'exact' ? c[k] !== cost[k] : c[k] < cost[k]) return false;
      }
    }
    if (mvMin !== null && o.mv < mvMin) return false;
    if (mvMax !== null && o.mv > mvMax) return false;
    if (locked && locked.oracle && !locked.oracle(o)) return false;
    return true;
  };

  return p => {
    if (setSel && !setSel.has(p.s)) return false;
    if (rar && !rar.has(p.r)) return false;
    if (stat && !stat.has(p.generic ? 'n' : getStatus(p.id))) return false;
    if (locked && locked.print && !locked.print(p)) return false;
    const oi = p.generic ? -1 : p.o;
    if (oi < 0) return oracleTest(p.O);
    let v = cache[oi];
    if (v === 0) { v = oracleTest(p.O) ? 1 : 2; cache[oi] = v; }
    return v === 1;
  };
}

// ---- Sorting ----
export const SORTS = [
  ['default', 'Set code & collector number'],
  ['name', 'Card name'],
  ['color', 'Colour'],
  ['release', 'Set & collector number (oldest first)'],
];
const setDate = s => { const x = D.sets.get(s); return (x && x.d) || '9999'; };
const cmpStr = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const cmpDefault = (a, b) => cmpStr(a.s, b.s) || (a.cnN - b.cnN) || cmpStr(a.cn, b.cn) || cmpStr(a.l || '', b.l || '');
export const COMPARE = {
  default: cmpDefault,
  name: (a, b) => cmpStr(a.O.nl, b.O.nl) || cmpDefault(a, b),
  color: (a, b) => (a.O.ck - b.O.ck) || cmpStr(a.O.nl, b.O.nl) || cmpDefault(a, b),
  release: (a, b) => cmpStr(setDate(a.s), setDate(b.s)) || cmpStr(a.s, b.s) || (a.cnN - b.cnN) || cmpStr(a.cn, b.cn) || cmpStr(a.l || '', b.l || ''),
};
function order(key) {
  if (!D.orders[key]) D.orders[key] = D.P.slice().sort(COMPARE[key]);
  return D.orders[key];
}

// source: 'all' or an array of prints
export function runQuery(source, st, locked) {
  const test = buildTest(st, locked);
  const key = st.sort.key, dir = st.sort.dir;
  if (source === 'all') {
    const ord = order(key), out = [];
    if (dir > 0) { for (let i = 0; i < ord.length; i++) if (test(ord[i])) out.push(ord[i]); }
    else { for (let i = ord.length - 1; i >= 0; i--) if (test(ord[i])) out.push(ord[i]); }
    return out;
  }
  const out = source.filter(test).sort(COMPARE[key]);
  if (dir < 0) out.reverse();
  return out;
}

// ---- Deck rules ----
export function deckCommanders(deck) { return deck.cmd.map(getPrint).filter(Boolean); }
export function deckIdentity(deck) { let m = 0; for (const p of deckCommanders(deck)) m |= p.O.im; return m; }
export function deckCount(deck) { return deck.cmd.length + deck.cards.reduce((n, c) => n + c.q, 0); }
export function maxCopies(o) { return (o.bs || o.an === -1) ? Infinity : (o.an || 1); }
export function copiesInDeck(deck, oid) {
  let n = 0;
  for (const id of deck.cmd) { const p = getPrint(id); if (p && p.O.id === oid) n++; }
  for (const c of deck.cards) { const p = getPrint(c.id); if (p && p.O.id === oid) n += c.q; }
  return n;
}
export function deckEntry(deck, printId) { return deck.cards.find(c => c.id === printId) || null; }
export function inDeck(deck, p) {
  return deck.cmd.includes(p.id) || deck.cards.some(c => { const q = getPrint(c.id); return q && q.O.id === p.O.id; });
}

export function eligibility(deck, p) {
  if (p.O.xo) return { ok: false, why: 'Collection only' };
  if (!deck.cmd.length) return { ok: false, why: 'No commander yet' };
  const m = deckIdentity(deck);
  if (p.O.im & ~m) return { ok: false, why: 'Outside the colour identity' };
  if (copiesInDeck(deck, p.O.id) >= maxCopies(p.O)) return { ok: false, why: 'Already in this deck', inDeck: true };
  return { ok: true };
}

export function canHavePartner(o) { return !!(o.pk || o.doc); }
export function partnerOK(a, b) {
  if (!a || !b || a.id === b.id) return false;
  const pa = a.pk || '', pb = b.pk || '';
  if (pa === 'p' && pb === 'p') return true;
  if (pa.startsWith('p:') && pa === pb) return true;
  if (pa.startsWith('w:') && pa.slice(2) === b.n) return true;
  if (pb.startsWith('w:') && pb.slice(2) === a.n) return true;
  if (pa === 'ff' && pb === 'ff') return true;
  if (pa === 'cb' && b.bg) return true;
  if (pb === 'cb' && a.bg) return true;
  if (pa === 'dc' && b.doc) return true;
  if (pb === 'dc' && a.doc) return true;
  return false;
}
export function partnerLabel(o) {
  const pk = o.pk || '';
  if (pk === 'cb') return 'Background';
  if (pk === 'dc') return 'Doctor';
  if (o.doc) return "Doctor's companion";
  if (pk.startsWith('w:')) return pk.slice(2);
  return 'Partner';
}

export function deckStats(deck) {
  const s = {
    count: deckCount(deck), identity: deckIdentity(deck), types: {}, curve: new Array(8).fill(0),
    own: { c: 0, w: 0, n: 0, generic: 0 }, avg: 0, outside: [], illegal: [], lands: 0,
  };
  const m = s.identity;
  let mvSum = 0, mvN = 0;
  const all = [...deck.cmd.map(id => ({ id, q: 1, cmd: true })), ...deck.cards];
  for (const e of all) {
    const p = getPrint(e.id);
    if (!p) continue;
    const o = p.O;
    if (p.generic) s.own.generic += e.q; else s.own[getStatus(p.id)] += e.q;
    if (o.xo) continue;
    for (const t of TYPES) if (o.front.includes(t)) s.types[t] = (s.types[t] || 0) + e.q;
    if (o.isLand) s.lands += e.q;
    else { mvSum += o.mv * e.q; mvN += e.q; s.curve[Math.min(7, Math.floor(o.mv))] += e.q; }
    if (!e.cmd && deck.cmd.length && (o.im & ~m)) s.outside.push(p);
    if (o.lg !== 'legal' && !p.generic) s.illegal.push(p);
  }
  s.avg = mvN ? mvSum / mvN : 0;
  return s;
}

// ---- Colour identity names for statistics ----
export const IDENTITIES = [
  ['', 'Colourless'], ['W', 'White'], ['U', 'Blue'], ['B', 'Black'], ['R', 'Red'], ['G', 'Green'],
  ['WU', 'Azorius'], ['UB', 'Dimir'], ['BR', 'Rakdos'], ['RG', 'Gruul'], ['WG', 'Selesnya'],
  ['WB', 'Orzhov'], ['UR', 'Izzet'], ['BG', 'Golgari'], ['WR', 'Boros'], ['UG', 'Simic'],
  ['WUB', 'Esper'], ['UBR', 'Grixis'], ['BRG', 'Jund'], ['WRG', 'Naya'], ['WUG', 'Bant'],
  ['WBG', 'Abzan'], ['WUR', 'Jeskai'], ['UBG', 'Sultai'], ['WBR', 'Mardu'], ['URG', 'Temur'],
  ['UBRG', 'No white'], ['WBRG', 'No blue'], ['WURG', 'No black'], ['WUBG', 'No red'], ['WUBR', 'No green'],
  ['WUBRG', 'Five colours'],
];

// The most useful default printing for a name (newest non-promo English printing).
export function defaultPrintForOracle(oi, setCode) {
  let best = null;
  for (const p of printsOf(oi)) {
    if (p.l) continue;
    if (setCode && p.s !== setCode) continue;
    if (!best) { best = p; continue; }
    const score = x => (x.pr ? 0 : 1) * 1e9 + (parseInt((x.d || '0').replace(/-/g, ''), 10) || 0);
    if (score(p) > score(best)) best = p;
  }
  return best;
}
let printsByOracle = null;
export function printsOf(oi) {
  if (!printsByOracle || printsByOracle.n !== D.P.length) {
    const map = new Map();
    for (const p of D.P) { let a = map.get(p.o); if (!a) map.set(p.o, a = []); a.push(p); }
    printsByOracle = { map, n: D.P.length };
  }
  return printsByOracle.map.get(oi) || [];
}
