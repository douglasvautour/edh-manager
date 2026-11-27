// Combos from Commander Spellbook (commanderspellbook.com), plus EDHREC links.
import { h, clear, icon, openSheet, toast, nav, pips, fmt } from './ui.js';
import { D, getPrint, imageUrl, displayName, defaultPrintForOracle, printsOf, mask, maskToStr, eligibility, inDeck, deckCommanders } from './cards.js';
import { state as user, act, getStatus, setStatusRaw, STATUS_LABEL, getDeck } from './store.js';
import * as idb from './idb.js';
import { openCardDetail, openActionSheet } from './pages.js';

const API = 'https://backend.commanderspellbook.com';
const SITE = 'https://commanderspellbook.com';
const CARD_CACHE_DAYS = 7;
const SHOW_FIRST = 5;

// ---------- EDHREC links ----------
function slug(name) {
  return name.split(' // ')[0].toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['’,.!?:"]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
export function edhrecCardUrl(o) { return 'https://edhrec.com/cards/' + slug(o.n); }
export function edhrecCommanderUrl(cmdOracles) {
  return 'https://edhrec.com/commanders/' + cmdOracles.map(o => slug(o.n)).sort().join('-');
}

// ---------- API ----------
const camel = k => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const g = (o, k) => (o == null ? undefined : (o[k] !== undefined ? o[k] : o[camel(k)]));

function normVariant(v) {
  return {
    id: String(g(v, 'id')),
    uses: (g(v, 'uses') || []).map(u => {
      const c = g(u, 'card') || {};
      return { name: g(c, 'name') || '', oid: g(c, 'oracle_id') || '', q: g(u, 'quantity') || 1, cmdr: !!g(u, 'must_be_commander') };
    }),
    requires: (g(v, 'requires') || []).map(r => g(g(r, 'template'), 'name')).filter(Boolean),
    produces: (g(v, 'produces') || []).map(p => g(g(p, 'feature'), 'name')).filter(Boolean),
    identity: String(g(v, 'identity') || '').toUpperCase().replace(/[^WUBRG]/g, ''),
    easy: g(v, 'easy_prerequisites') || '',
    notable: g(v, 'notable_prerequisites') || '',
    steps: g(v, 'description') || '',
    mana: g(v, 'mana_needed') || '',
    popularity: g(v, 'popularity') || 0,
    legal: (g(v, 'legalities') || {}).commander !== false,
  };
}

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) { const e = new Error('Commander Spellbook returned ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

// Combos that include one card. Cached on the device for a week.
export async function fetchCardCombos(o, force = false) {
  const key = 'combos:card:' + o.id;
  if (!force) {
    try { const c = await idb.get(key); if (c && Date.now() - c.time < CARD_CACHE_DAYS * 864e5) return c; } catch { /* ignore */ }
  }
  const front = o.n.split(' // ')[0];
  const q = `card:"${front.replace(/"/g, '')}"`;
  const base = `${API}/variants/?q=${encodeURIComponent(q)}&limit=50&count=true`;
  let j;
  try { j = await getJSON(base + '&ordering=-popularity'); }
  catch (e) { if (e.status === 400) j = await getJSON(base); else throw e; }
  const lowerFront = front.toLowerCase();
  const variants = (j.results || []).map(normVariant).filter(v => v.uses.some(u =>
    u.oid === o.id || u.name.toLowerCase() === o.nl || u.name.split(' // ')[0].toLowerCase() === lowerFront));
  const out = { time: Date.now(), count: Math.max(j.count || 0, variants.length), variants };
  try { await idb.put(key, out); } catch { /* ignore */ }
  return out;
}

// Combos in a deck and combos one card away.
export async function fetchDeckCombos(deck) {
  const nameOf = id => { const p = getPrint(id); return p ? p.O.n : null; };
  const body = {
    commanders: deck.cmd.map(nameOf).filter(Boolean).map(card => ({ card, quantity: 1 })),
    main: deck.cards.map(c => ({ card: nameOf(c.id), quantity: c.q })).filter(c => c.card),
  };
  const merged = { included: [], almost: [] };
  let url = `${API}/find-my-combos?limit=100`;
  for (let page = 0; url && page < 5; page++) {
    let j;
    try {
      j = await getJSON(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {
      if (e.status) throw e;
      // Fall back to a plain-text deck list (a "simple" request some servers allow when JSON isn't)
      const text = [...body.commanders, ...body.main].map(c => `${c.quantity} ${c.card}`).join('\n');
      j = await getJSON(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text });
    }
    const res = Array.isArray(j.results) ? j.results[0] || {} : (j.results || j);
    merged.included.push(...(g(res, 'included') || []).map(normVariant));
    merged.almost.push(...(g(res, 'almost_included') || []).map(normVariant));
    url = j.next || null;
  }
  return merged;
}

// ---------- Pieces & ownership ----------
function oracleIndexFor(u) {
  if (u.oid && D.byOid.has(u.oid)) return D.byOid.get(u.oid);
  const oi = D.byName.get(u.name.toLowerCase());
  return oi;
}
function statusOfOracle(oi) {
  let best = 'n', owned = null, wished = null;
  for (const p of printsOf(oi)) {
    const s = getStatus(p.id);
    if (s === 'c' && !owned) owned = p;
    if (s === 'w' && !wished) wished = p;
  }
  if (owned) best = 'c'; else if (wished) best = 'w';
  return { status: best, print: owned || wished || defaultPrintForOracle(oi) || printsOf(oi)[0] || null };
}
function pieces(v) {
  return v.uses.map(u => {
    const oi = oracleIndexFor(u);
    if (oi === undefined) return { ...u, p: null, status: 'n' };
    const s = statusOfOracle(oi);
    return { ...u, p: s.print, status: s.status, oi };
  });
}
function annotate(v) {
  const ps = pieces(v);
  const missing = ps.filter(x => x.status !== 'c');
  return { ...v, pieces: ps, missing, ready: missing.length === 0 };
}

// ---------- Rendering ----------
function pieceEl(x, ctx) {
  const isThis = ctx.thisOid && x.p && x.p.O.id === ctx.thisOid;
  const name = x.p ? displayName(x.p) : x.name;
  const img = h('div', { class: 'piece-img' },
    h('span', { class: 'tile-fallback' }, name),
    x.p && imageUrl(x.p, 'small') ? h('img', { src: imageUrl(x.p, 'small'), alt: name, draggable: false, onerror: e => e.target.remove() }) : null);
  const deck = ctx.deckId ? getDeck(ctx.deckId) : null;
  let deckBit = null;
  if (deck && x.p && !inDeck(deck, x.p)) {
    const el = eligibility(deck, x.p);
    deckBit = el.ok
      ? h('button', { class: 'btn small primary piece-add', onclick: e => { e.stopPropagation(); import('./decks.js').then(m => m.addToDeck(deck.id, x.p.id)); } }, 'Add')
      : h('span', { class: 'muted piece-note' }, el.why);
  }
  const wrap = h('div', { class: 'piece' + (isThis ? ' this' : '') },
    h('button', { class: 'piece-btn', 'aria-label': name, onclick: () => x.p && openCardDetail({ list: [x.p], index: 0, deckId: ctx.deckId }) }, img),
    isThis ? h('span', { class: 'this-tag' }, 'THIS CARD') : h('div', { class: 'piece-name' }, name, x.q > 1 ? ` ×${x.q}` : ''),
    x.cmdr ? h('span', { class: 'this-tag' }, 'AS COMMANDER') : null,
    x.p ? h('span', { class: 'st st-' + x.status }, STATUS_LABEL[x.status]) : h('span', { class: 'muted piece-note' }, 'Not in card data'),
    deckBit);
  if (x.p) {
    let t;
    wrap.addEventListener('contextmenu', e => { e.preventDefault(); openActionSheet(x.p, { deckId: ctx.deckId }); });
    wrap.addEventListener('pointerdown', () => { t = setTimeout(() => openActionSheet(x.p, { deckId: ctx.deckId }), 450); });
    ['pointerup', 'pointercancel', 'pointermove'].forEach(ev => wrap.addEventListener(ev, () => clearTimeout(t)));
  }
  return wrap;
}

export function renderCombo(v, ctx = {}) {
  const missingNames = v.missing.map(x => (x.p ? displayName(x.p) : x.name) + (x.status === 'w' ? ' (on your wishlist)' : ''));
  const toWish = v.missing.filter(x => x.p && x.status === 'n');
  const how = h('details', { class: 'combo-how' }, h('summary', null, 'How it works'));
  const req = [v.easy, v.notable, v.requires.length ? 'Also needs: ' + v.requires.join('; ') : '', v.mana ? 'Mana needed: ' + v.mana : ''].filter(Boolean);
  for (const r of req) how.append(h('p', { class: 'muted' }, r));
  const steps = v.steps.split('\n').map(s => s.trim()).filter(Boolean);
  if (steps.length) how.append(h('ol', null, steps.map(s => h('li', null, s))));
  if (v.produces.length > 4) how.append(h('p', { class: 'muted' }, 'Results: ' + v.produces.join(', ')));

  return h('div', { class: 'combo' + (v.ready ? ' ready' : '') },
    h('div', { class: 'combo-head' },
      h('div', { class: 'results' }, v.produces.slice(0, 4).map(r => h('span', { class: 'result' }, r))),
      pips(v.identity || 'C', 'small')),
    h('div', { class: 'pieces' }, v.pieces.map(x => pieceEl(x, ctx))),
    v.ready ? h('div', { class: 'ready-line' }, icon('check'), ' You own every piece')
      : h('div', { class: 'missing-line' }, `Missing ${v.missing.length}: ${missingNames.join(', ')}`),
    !v.legal ? h('div', { class: 'warn-line' }, '⚠️ Uses a card that isn’t legal in Commander') : null,
    how,
    h('div', { class: 'combo-actions' },
      ctx.deckId ? null : h('button', { class: 'btn primary', onclick: () => startDeckFromCombo(v) }, 'Start a deck'),
      toWish.length ? h('button', { class: 'btn', onclick: () => {
        act(`Wishlisted ${toWish.length} combo ${toWish.length === 1 ? 'piece' : 'pieces'}`, { ids: toWish.map(x => x.p.id) }, () => toWish.forEach(x => setStatusRaw(x.p.id, 'w')));
        toast(`Added ${toWish.length} to your wishlist`);
      } }, 'Wishlist missing') : null,
      h('a', { class: 'btn', href: `${SITE}/combo/${encodeURIComponent(v.id)}/`, target: '_blank', rel: 'noopener' }, 'Spellbook ', icon('external'))));
}

function sortCombos(list) {
  return list.sort((a, b) => (b.ready - a.ready) || (a.missing.length - b.missing.length) || (b.popularity - a.popularity));
}

// ---------- Card detail section ----------
export function cardCombosSection(p) {
  const o = p.O;
  const wrap = h('div', { class: 'combos-section' });
  if (p.generic || o.xo) return null;
  let data = null, filter = 'all', shown = SHOW_FIRST, error = null, loading = true;

  const render = () => {
    clear(wrap);
    const title = h('h3', { class: 'section-title' }, 'Combos' + (data ? ` (${fmt(data.count)})` : ''));
    wrap.append(title);
    if (loading) { wrap.append(h('p', { class: 'muted' }, 'Looking up combos on Commander Spellbook…')); return; }
    if (error) {
      wrap.append(h('p', { class: 'muted' }, 'Couldn’t reach Commander Spellbook. Combos need an internet connection.'),
        h('button', { class: 'btn', onclick: () => load(true) }, 'Try again'));
      return;
    }
    const all = sortCombos(data.variants.map(annotate));
    if (!all.length) { wrap.append(h('p', { class: 'muted' }, 'No known combos use this card.')); attrib(); return; }
    const own = all.filter(v => v.ready), one = all.filter(v => v.missing.length === 1);
    const seg = h('div', { class: 'seg small combo-filter' },
      [['all', `All · ${all.length}`], ['own', `Own all · ${own.length}`], ['one', `Missing 1 · ${one.length}`]].map(([k, label]) =>
        h('button', { class: 'seg-btn' + (filter === k ? ' on' : ''), onclick: () => { filter = k; shown = SHOW_FIRST; render(); } }, label)));
    wrap.append(seg);
    const list = filter === 'own' ? own : filter === 'one' ? one : all;
    if (!list.length) wrap.append(h('p', { class: 'muted' }, filter === 'own' ? 'You don’t own every piece of any of these combos yet.' : 'No combos are missing exactly one card.'));
    list.slice(0, shown).forEach(v => wrap.append(renderCombo(v, { thisOid: o.id })));
    if (list.length > shown) wrap.append(h('button', { class: 'btn block', onclick: () => { shown += 10; render(); } }, `Show ${Math.min(10, list.length - shown)} more combos`));
    if (data.count > data.variants.length) {
      wrap.append(h('a', { class: 'btn block', target: '_blank', rel: 'noopener', href: `${SITE}/search/?q=${encodeURIComponent(`card:"${o.n.split(' // ')[0]}"`)}` },
        `See all ${fmt(data.count)} on Commander Spellbook `, icon('external')));
    }
    attrib();
  };
  const attrib = () => wrap.append(h('p', { class: 'attrib' }, 'Combo data from Commander Spellbook',
    data && data.time ? ` · checked ${new Date(data.time).toLocaleDateString()}` : '',
    ' · ', h('button', { class: 'text-btn small inline', onclick: () => load(true) }, 'Refresh')));
  const load = async (force) => {
    loading = true; error = null; render();
    try { data = await fetchCardCombos(o, force); } catch (e) { console.warn(e); error = e; }
    loading = false; render();
  };
  wrap.rerender = render;
  load(false);
  return wrap;
}

// ---------- Deck section ----------
export function deckCombosPanel(deckId) {
  let open = false, data = null, loading = false, error = null, sig = '', shownIn = SHOW_FIRST, shownAlmost = SHOW_FIRST;
  const body = h('div', { class: 'deck-combos-body' });
  const details = h('details', { class: 'stats-more deck-combos' }, h('summary', null, 'Combos'), body);
  details.addEventListener('toggle', () => { open = details.open; if (open) refresh(); });

  const signature = d => [...d.cmd, ...d.cards.map(c => c.id)].map(id => { const p = getPrint(id); return p ? p.O.id : ''; }).sort().join('|');
  const render = () => {
    clear(body);
    const d = getDeck(deckId);
    if (!d) return;
    if (loading) { body.append(h('p', { class: 'muted' }, 'Checking this deck on Commander Spellbook…')); return; }
    if (error) { body.append(h('p', { class: 'muted' }, 'Couldn’t reach Commander Spellbook. Combos need an internet connection.'), h('button', { class: 'btn', onclick: () => { sig = ''; refresh(); } }, 'Try again')); return; }
    if (!data) return;
    const inc = sortCombos(data.included.map(annotate));
    const almost = sortCombos(data.almost.map(annotate));
    body.append(h('h4', { class: 'sub-title' }, `In this deck (${inc.length})`));
    if (!inc.length) body.append(h('p', { class: 'muted' }, 'No complete combos in this deck yet.'));
    inc.slice(0, shownIn).forEach(v => body.append(renderCombo(v, { deckId })));
    if (inc.length > shownIn) body.append(h('button', { class: 'btn block', onclick: () => { shownIn += 10; render(); } }, `Show ${Math.min(10, inc.length - shownIn)} more`));
    body.append(h('h4', { class: 'sub-title' }, `One card away (${almost.length})`));
    if (!almost.length) body.append(h('p', { class: 'muted' }, d.cmd.length ? 'No combos are one card away.' : 'Choose a commander to see combos that fit its colours.'));
    almost.slice(0, shownAlmost).forEach(v => body.append(renderCombo(v, { deckId })));
    if (almost.length > shownAlmost) body.append(h('button', { class: 'btn block', onclick: () => { shownAlmost += 10; render(); } }, `Show ${Math.min(10, almost.length - shownAlmost)} more`));
    body.append(h('p', { class: 'attrib' }, 'Combo data from Commander Spellbook'));
  };
  let timer = null;
  const refresh = () => {
    const d = getDeck(deckId);
    if (!open || !d) return;
    const s = signature(d);
    if (s === sig && (data || loading)) { render(); return; }
    clearTimeout(timer);
    timer = setTimeout(async () => {
      sig = s; loading = true; error = null; render();
      try { data = await fetchDeckCombos(getDeck(deckId)); } catch (e) { console.warn(e); error = e; data = null; }
      loading = false; render();
    }, data ? 600 : 0);
  };
  details.refresh = refresh;
  return details;
}

// ---------- Start a deck from a combo ----------
async function startDeckFromCombo(v) {
  const decks = await import('./decks.js');
  const reps = v.pieces.filter(x => x.p && !x.p.O.xo);
  const cmdPiece = reps.find(x => x.cmdr && x.p.O.cmd);
  const cards = reps.filter(x => x !== cmdPiece).map(x => ({ id: x.p.id, q: x.q || 1 }));
  const first = reps[0] ? reps[0].p.O.n.split(' // ')[0].split(',')[0] : 'Combo';
  const d = decks.createDeck(`${first} combo`, cmdPiece ? [cmdPiece.p.id] : [], cards);
  nav.popToRoot('decks');
  nav.show('decks');
  decks.openDeck(d.id);
  if (!cmdPiece) setTimeout(() => decks.openCommanderPicker(d.id, 0, mask(v.identity)), 250);
  toast('Deck created from the combo');
}
