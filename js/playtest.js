// Playtest ("goldfish"): shuffle the 99, keep or mulligan, then play turns:
// draw, play lands and spells, tap and untap, cast your commander.
import { h, clear, icon, topBar, nav, fmt, openSheet, toast } from './ui.js';
import { getPrint, imageUrl, displayName, deckCommanders } from './cards.js';
import { getDeck } from './store.js';
import { openCardDetail } from './pages.js';

const HAND_SIZE = 7;

function randomInt(n) { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] % n; }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const isLand = p => p.O.isLand;
const isSpell = p => !isLand(p) && /\b(Instant|Sorcery)\b/.test(p.O.front);
let uid = 0;
const card = p => ({ p, id: ++uid, tapped: false });

function buildLibrary(deck) {
  const lib = [];
  for (const c of deck.cards) { const p = getPrint(c.id); if (p) for (let i = 0; i < c.q; i++) lib.push(card(p)); }
  return lib;
}

export function openPlaytest(deckId) {
  const deck = getDeck(deckId);
  if (!deck) return;
  const g = {}; // game state
  let games = 0;

  function newGame() {
    const d = getDeck(deckId);
    games++;
    Object.assign(g, {
      library: shuffle(buildLibrary(d)), hand: [], lands: [], perms: [], grave: [],
      command: deckCommanders(d).map(p => ({ ...card(p), tax: 0 })),
      turn: 0, mulligans: 0, toBottom: 0, drawn: 0, landPlayedThisTurn: false,
    });
    draw(HAND_SIZE, true);
    render();
  }
  function draw(n = 1, quiet) {
    for (let i = 0; i < n; i++) {
      const c = g.library.shift();
      if (!c) { if (!quiet) toast('Your library is empty', false); break; }
      c.tapped = false; g.hand.push(c); g.drawn++;
    }
  }
  function mulligan() {
    g.library = shuffle([...g.library, ...g.hand]); g.hand = [];
    g.mulligans++;
    draw(HAND_SIZE, true);
    render();
  }
  function keep() {
    // Commander: the first mulligan is free (London mulligan after that)
    g.toBottom = Math.max(0, g.mulligans - 1);
    if (!g.toBottom) startTurn();
    render();
  }
  function startTurn() {
    g.turn++;
    for (const c of [...g.lands, ...g.perms]) c.tapped = false;
    g.landPlayedThisTurn = false;
    draw(1);
  }
  const remove = c => { for (const z of ['hand', 'lands', 'perms', 'grave', 'library']) { const i = g[z].indexOf(c); if (i >= 0) { g[z].splice(i, 1); return z; } } return null; };
  function play(c) {
    remove(c);
    c.tapped = false;
    if (isLand(c.p)) { g.lands.push(c); g.landPlayedThisTurn = true; }
    else if (isSpell(c.p)) g.grave.push(c);
    else g.perms.push(c);
  }
  function castCommander(c) {
    g.command.splice(g.command.indexOf(c), 1);
    c.cmd = true; c.tapped = false;
    g.perms.push(c);
    c.tax += 0; // tax is paid on this cast; it goes up when it returns
  }
  function toCommandZone(c) { remove(c); c.tax += 2; c.tapped = false; g.command.push(c); }

  // ---------- UI ----------
  const status = h('div', { class: 'pt-status' });
  const banner = h('div', { class: 'pt-banner' });
  const zones = h('div', { class: 'pt-zones' });
  const bar = h('div', { class: 'pt-bar' });
  const el = h('section', { class: 'playtest-page' },
    topBar({ back: () => nav.pop(), title: 'Playtest', right: [h('button', { class: 'text-btn', onclick: newGame }, 'New game')] }),
    h('div', { class: 'scroller pt-scroll' }, h('h2', { class: 'pt-deck-name' }, deck.name), status, banner, zones),
    bar);

  const tile = (c, onTap, extra) => {
    const p = c.p;
    const img = p.generic && !imageUrl(p)
      ? h('div', { class: 'tile-img generic g-' + (p.O.ci || 'C') }, h('span', { class: 'generic-name' }, p.O.n))
      : h('div', { class: 'tile-img' }, h('span', { class: 'tile-fallback' }, displayName(p)),
          imageUrl(p) ? h('img', { src: imageUrl(p), alt: displayName(p), draggable: false, onerror: e => e.target.remove() }) : null);
    return h('button', { class: 'pt-card' + (c.tapped ? ' tapped' : ''), 'aria-label': displayName(p) + (c.tapped ? ', tapped' : ''), onclick: onTap }, img, extra || null);
  };
  const zone = (title, list, onTap, cls = '', empty = '') => {
    if (!list.length && !empty) return null;
    return h('div', { class: 'pt-zone ' + cls },
      h('h3', { class: 'section-title' }, `${title}${list.length ? ` (${list.length})` : ''}`),
      list.length ? h('div', { class: 'pt-grid' }, list.map(c => tile(c, () => onTap(c)))) : h('p', { class: 'muted small' }, empty));
  };

  function render() {
    const lands = g.lands.length, untapped = g.lands.filter(c => !c.tapped).length;
    status.textContent = g.turn
      ? `Turn ${g.turn} · ${lands} ${lands === 1 ? 'land' : 'lands'} (${untapped} untapped) · ${fmt(g.library.length)} in library`
      : `Opening hand${g.mulligans ? ` · mulligan ${g.mulligans}${g.mulligans === 1 ? ' (free)' : ''}` : ''} · ${fmt(g.library.length)} in library`;
    clear(banner);
    if (g.toBottom) banner.append(h('div', { class: 'pt-note' }, `Tap ${g.toBottom} ${g.toBottom === 1 ? 'card' : 'cards'} to put on the bottom of your library.`));
    else if (g.turn && g.landPlayedThisTurn) banner.append(h('div', { class: 'pt-note quiet' }, 'Land played this turn.'));

    clear(zones);
    const handTap = c => {
      if (g.toBottom) { remove(c); g.library.push(c); g.toBottom--; if (!g.toBottom) startTurn(); render(); return; }
      if (!g.turn) { openCardDetail({ list: g.hand.map(x => x.p), index: g.hand.indexOf(c) }); return; }
      handSheet(c);
    };
    zones.append(
      zone('Hand', g.hand, handTap, 'hand', 'No cards in hand.'),
      g.command.length ? h('div', { class: 'pt-zone' }, h('h3', { class: 'section-title' }, 'Command zone'),
        h('div', { class: 'pt-grid' }, g.command.map(c => tile(c, () => commandSheet(c), c.tax ? h('span', { class: 'pt-tax' }, `Tax +${c.tax}`) : null)))) : null,
      g.turn ? zone('Lands', g.lands, c => { c.tapped = !c.tapped; render(); }, 'lands', 'No lands yet.') : null,
      g.turn ? zone('Battlefield', g.perms, c => { c.tapped = !c.tapped; render(); }, 'perms', 'Nothing else on the battlefield yet.') : null,
      g.grave.length ? zone('Graveyard', g.grave, c => graveSheet(c), 'grave') : null);
    if (g.turn && (g.lands.length || g.perms.length)) zones.append(h('p', { class: 'muted small' }, 'Tap a card on the battlefield to tap or untap it. Hold it for more options.'));
    bindHolds();

    clear(bar);
    if (!g.turn && !g.toBottom) {
      bar.append(h('button', { class: 'btn', onclick: mulligan }, 'Mulligan'), h('button', { class: 'btn primary', onclick: keep }, 'Keep hand'));
    } else if (g.turn) {
      bar.append(h('button', { class: 'btn', onclick: () => { draw(1); render(); } }, 'Draw a card'),
        h('button', { class: 'btn primary', onclick: () => { startTurn(); render(); } }, `Next turn (${g.turn + 1})`));
    }
  }

  // Hold a battlefield card for more options
  function bindHolds() {
    zones.querySelectorAll('.lands .pt-card, .perms .pt-card').forEach((b, idx) => {
      const list = [...g.lands, ...g.perms];
      const c = list[idx];
      let t, fired = false;
      b.addEventListener('pointerdown', () => { fired = false; t = setTimeout(() => { fired = true; permSheet(c); }, 450); });
      ['pointerup', 'pointercancel', 'pointermove'].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
      b.addEventListener('click', e => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
      b.addEventListener('contextmenu', e => { e.preventDefault(); permSheet(c); });
    });
  }

  const sheetHead = (c, sub) => h('div', { class: 'as-head' },
    h('div', { class: 'as-thumb' }, imageUrl(c.p, 'small') ? h('img', { src: imageUrl(c.p, 'small'), alt: '', onerror: e => e.target.remove() }) : null),
    h('div', { class: 'grow' }, h('div', { class: 'as-name' }, displayName(c.p)), h('div', { class: 'muted' }, sub || c.p.O.t)));
  const actionSheet = (c, sub, actions) => openSheet((b, s) => {
    b.append(sheetHead(c, sub));
    for (const [label, fn, cls] of actions) if (label) b.append(h('button', { class: 'btn block ' + (cls || ''), onclick: () => { s.close(); fn(); render(); } }, label));
    b.append(h('button', { class: 'btn block', onclick: () => { s.close(); openCardDetail({ list: [c.p], index: 0 }); } }, 'View details'));
  });

  function handSheet(c) {
    const where = isLand(c.p) ? 'Play land' : isSpell(c.p) ? 'Cast (then to graveyard)' : 'Cast onto the battlefield';
    actionSheet(c, g.landPlayedThisTurn && isLand(c.p) ? 'You’ve already played a land this turn' : null, [
      [where, () => play(c), 'primary'],
      ['Discard', () => { remove(c); g.grave.push(c); }],
      ['Put on top of library', () => { remove(c); g.library.unshift(c); }],
      ['Put on bottom of library', () => { remove(c); g.library.push(c); }],
    ]);
  }
  function permSheet(c) {
    actionSheet(c, null, [
      [c.tapped ? 'Untap' : 'Tap', () => { c.tapped = !c.tapped; }, 'primary'],
      [c.cmd ? 'Return to command zone (tax +2)' : null, () => toCommandZone(c)],
      ['Return to hand', () => { remove(c); c.tapped = false; g.hand.push(c); }],
      ['Put into graveyard', () => { remove(c); c.tapped = false; g.grave.push(c); }],
    ]);
  }
  function graveSheet(c) {
    actionSheet(c, 'In your graveyard', [
      ['Return to hand', () => { remove(c); g.hand.push(c); }, 'primary'],
      ['Return to the battlefield', () => { remove(c); (isLand(c.p) ? g.lands : g.perms).push(c); }],
      [c.cmd ? 'Move to command zone (tax +2)' : null, () => toCommandZone(c)],
    ]);
  }
  function commandSheet(c) {
    if (!g.turn) { openCardDetail({ list: [c.p], index: 0 }); return; }
    const cost = c.p.O.mv + c.tax;
    actionSheet(c, `Costs ${cost} mana${c.tax ? ` including ${c.tax} commander tax` : ''}`, [
      ['Cast commander', () => castCommander(c), 'primary'],
    ]);
  }

  newGame();
  nav.push({ el });
}
