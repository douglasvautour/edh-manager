// Playtest ("goldfish"): shuffle the 99, keep or mulligan, then play turns.
// Layout: battlefield on top, turn buttons, then your hand fanned at the bottom
// with the commander and graveyard at the bottom right.
import { h, clear, topBar, nav, fmt, openSheet, toast } from './ui.js';
import { getPrint, imageUrl, displayName, deckCommanders } from './cards.js';
import { getDeck } from './store.js';
import { openCardDetail } from './pages.js';

const HAND_SIZE = 7;
const RATIO = 680 / 488;

function randomInt(n) { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] % n; }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const isLand = p => p.O.isLand;
const isSpell = p => !isLand(p) && /\b(Instant|Sorcery)\b/.test(p.O.front);
const isCreature = p => /\bCreature\b/.test(p.O.front);
let uid = 0;
const card = p => ({ p, id: ++uid, tapped: false });

function buildLibrary(deck) {
  const lib = [];
  for (const c of deck.cards) { const p = getPrint(c.id); if (p) for (let i = 0; i < c.q; i++) lib.push(card(p)); }
  return lib;
}

// A card picture at an exact size (so every card is the same size, loaded or not)
function cardFace(p, w, cls = '') {
  const hgt = Math.round(w * RATIO);
  const src = imageUrl(p, w > 150 ? 'large' : 'normal');
  const el = h('div', { class: 'ptc ' + cls + (src ? '' : ' generic g-' + (p.O.ci || 'C')), style: { width: w + 'px', height: hgt + 'px' } },
    h('span', { class: 'ptc-name' }, displayName(p)),
    src ? h('img', { src, alt: displayName(p), draggable: false, onerror: e => e.target.remove() }) : null);
  return el;
}

export function openPlaytest(deckId) {
  const deck = getDeck(deckId);
  if (!deck) return;
  const g = {};
  let lifted = null; // card lifted out of the hand

  function newGame() {
    Object.assign(g, {
      library: shuffle(buildLibrary(getDeck(deckId))), hand: [], lands: [], perms: [], grave: [],
      command: deckCommanders(getDeck(deckId)).map(p => ({ ...card(p), tax: 0, cmd: true })),
      turn: 0, mulligans: 0, toBottom: 0, landPlayed: false,
    });
    lifted = null;
    draw(HAND_SIZE, true);
    render();
  }
  function draw(n = 1, quiet) {
    for (let i = 0; i < n; i++) {
      const c = g.library.shift();
      if (!c) { if (!quiet) toast('Your library is empty', false); break; }
      c.tapped = false; g.hand.push(c);
    }
  }
  function mulligan() { g.library = shuffle([...g.library, ...g.hand]); g.hand = []; g.mulligans++; draw(HAND_SIZE, true); render(); }
  function keep() { g.toBottom = Math.max(0, g.mulligans - 1); if (!g.toBottom) startTurn(); render(); }
  function startTurn() {
    g.turn++;
    for (const c of [...g.lands, ...g.perms]) c.tapped = false;
    g.landPlayed = false;
    draw(1);
  }
  const remove = c => { for (const z of ['hand', 'lands', 'perms', 'grave', 'library', 'command']) { const i = g[z].indexOf(c); if (i >= 0) { g[z].splice(i, 1); return z; } } return null; };
  function play(c) {
    remove(c); c.tapped = false;
    if (isLand(c.p)) { g.lands.push(c); g.landPlayed = true; }
    else if (isSpell(c.p)) g.grave.push(c);
    else g.perms.push(c);
  }
  function castCommander(c) { remove(c); c.tapped = false; g.perms.push(c); }
  function toCommandZone(c) { remove(c); c.tax += 2; c.tapped = false; g.command.push(c); }

  // ---------- Layout ----------
  const subtitle = h('span', { class: 'pt2-sub' });
  const titleEl = h('div', { class: 'pt2-title' }, h('strong', null, deck.name), subtitle);
  const field = h('div', { class: 'pt2-field' });
  const bar = h('div', { class: 'pt2-bar' });
  const dock = h('div', { class: 'pt2-dock' });
  const el = h('section', { class: 'playtest-page pt2' },
    topBar({ back: () => nav.pop(), titleEl, right: [h('button', { class: 'text-btn', onclick: newGame }, 'New game')] }),
    field, bar, dock);

  function render() {
    const lands = g.lands.length, untapped = g.lands.filter(c => !c.tapped).length;
    subtitle.textContent = g.turn
      ? `Turn ${g.turn} · ${lands} ${lands === 1 ? 'land' : 'lands'} (${untapped} untapped) · ${fmt(g.library.length)} in library`
      : `Opening hand${g.mulligans ? ` · mulligan ${g.mulligans}${g.mulligans === 1 ? ' (free)' : ''}` : ''} · ${fmt(g.library.length)} in library`;
    renderField(); renderBar(); renderDock(); renderLift();
  }

  // Battlefield
  function renderField() {
    clear(field);
    if (!g.turn) {
      field.append(h('div', { class: 'pt2-empty' },
        g.toBottom
          ? h('p', { class: 'pt-note' }, `Tap ${g.toBottom} ${g.toBottom === 1 ? 'card' : 'cards'} in your hand to put on the bottom of your library.`)
          : [h('p', null, h('strong', null, 'Your opening hand')), h('p', { class: 'muted' }, 'Keep it, or mulligan for a new 7. Your first mulligan is free.')]));
      return;
    }
    const creatures = g.perms.filter(c => isCreature(c.p));
    const others = g.perms.filter(c => !isCreature(c.p));
    const row = (label, list) => h('div', { class: 'pt2-row' },
      h('div', { class: 'row-label' }, `${label}${list.length ? ` · ${list.length}` : ''}`),
      list.length ? h('div', { class: 'pt2-cards' }, list.map(fieldCard)) : h('p', { class: 'muted small' }, 'None yet'));
    field.append(row('Lands', g.lands), row('Creatures', creatures), row('Artifacts, enchantments & others', others));
    if (g.landPlayed) field.append(h('p', { class: 'muted small pt2-hint' }, 'Land played this turn.'));
    else if (lands_or_perms()) field.append(h('p', { class: 'muted small pt2-hint' }, 'Tap a card to tap or untap it. Hold it for more options.'));
  }
  const lands_or_perms = () => g.lands.length + g.perms.length > 0;
  function fieldCard(c) {
    const w = 58;
    const b = h('button', { class: 'pt2-fc' + (c.tapped ? ' tapped' : ''), style: { width: (c.tapped ? Math.round(w * RATIO) : w) + 'px' }, 'aria-label': displayName(c.p) + (c.tapped ? ', tapped' : '') },
      cardFace(c.p, w));
    let t, fired = false;
    b.addEventListener('pointerdown', () => { fired = false; t = setTimeout(() => { fired = true; permSheet(c); }, 450); });
    ['pointerup', 'pointercancel', 'pointermove'].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
    b.addEventListener('contextmenu', e => { e.preventDefault(); permSheet(c); });
    b.addEventListener('click', () => { if (fired) { fired = false; return; } c.tapped = !c.tapped; render(); });
    return b;
  }

  // Buttons above the hand
  function renderBar() {
    clear(bar);
    if (g.toBottom) return;
    if (!g.turn) bar.append(h('button', { class: 'btn', onclick: mulligan }, 'Mulligan'), h('button', { class: 'btn primary', onclick: keep }, 'Keep hand'));
    else bar.append(h('button', { class: 'btn', onclick: () => { draw(1); render(); } }, 'Draw a card'),
      h('button', { class: 'btn primary', onclick: () => { startTurn(); render(); } }, `Next turn (${g.turn + 1})`));
  }

  // Hand (fanned) + commander + graveyard
  function renderDock() {
    clear(dock);
    const pileW = 54;
    const piles = h('div', { class: 'pt2-piles' });
    // Commander(s)
    const cmdPile = h('button', { class: 'pt2-pile', 'aria-label': 'Command zone', onclick: commandZoneTap },
      h('div', { class: 'pt2-stack', style: { width: pileW + 'px', height: Math.round(pileW * RATIO) + 'px' } },
        g.command.length ? g.command.slice(0, 2).map((c, i) => { const f = cardFace(c.p, pileW); f.style.left = (i * 4) + 'px'; f.style.top = (i * 4) + 'px'; return f; }) : h('div', { class: 'ptc ptc-empty', style: { width: pileW + 'px', height: Math.round(pileW * RATIO) + 'px' } }),
        g.command.length && Math.max(...g.command.map(c => c.tax)) ? h('span', { class: 'pt-tax' }, `Tax +${Math.max(...g.command.map(c => c.tax))}`) : null,
        g.command.length > 1 ? h('span', { class: 'pt2-count' }, String(g.command.length)) : null),
      h('span', null, 'Commander'));
    const top = g.grave[g.grave.length - 1];
    const gravePile = h('button', { class: 'pt2-pile', 'aria-label': `Graveyard, ${g.grave.length} cards`, onclick: openGraveyard },
      h('div', { class: 'pt2-stack', style: { width: pileW + 'px', height: Math.round(pileW * RATIO) + 'px' } },
        top ? cardFace(top.p, pileW) : h('div', { class: 'ptc ptc-empty', style: { width: pileW + 'px', height: Math.round(pileW * RATIO) + 'px' } }),
        g.grave.length ? h('span', { class: 'pt2-count' }, String(g.grave.length)) : null),
      h('span', null, 'Graveyard'));
    piles.append(cmdPile, gravePile);

    const fan = h('div', { class: 'pt2-fan' });
    dock.append(fan, piles);
    requestAnimationFrame(() => layoutFan(fan));
  }
  function layoutFan(fan) {
    clear(fan);
    const n = g.hand.length;
    const W = fan.clientWidth || 240;
    if (!n) { fan.style.height = '80px'; fan.append(h('p', { class: 'muted small pt2-nohand' }, 'No cards in hand')); return; }
    const spread = n > 1 ? Math.min(5, 26 / n) : 0;            // degrees between cards
    const maxAng = spread * (n - 1) / 2;
    const cw = Math.min(82, Math.max(54, W / 3.1));
    const ch = Math.round(cw * RATIO);
    const overhang = Math.ceil(Math.sin(maxAng * Math.PI / 180) * ch) + 4; // room for the tilt at each end
    const usable = W - overhang * 2;
    const step = n > 1 ? Math.min(cw * 0.7, (usable - cw) / (n - 1)) : 0;
    const total = cw + step * (n - 1);
    const x0 = overhang + (usable - total) / 2;
    const mid = (n - 1) / 2;
    const dip = k => Math.pow(Math.abs(k - mid) / Math.max(1, mid), 2) * 14; // outer cards sit a little lower
    fan.style.height = (ch + 14 + Math.ceil(Math.sin(maxAng * Math.PI / 180) * cw / 2) + 8) + 'px';
    g.hand.forEach((c, k) => {
      const b = h('button', { class: 'pt2-hc' + (lifted === c ? ' lifted-from' : ''), 'aria-label': displayName(c.p),
        style: { left: (x0 + k * step) + 'px', top: (4 + dip(k)) + 'px', width: cw + 'px', height: ch + 'px', transform: `rotate(${(k - mid) * spread}deg)`, zIndex: k + 1 },
        onclick: () => handTap(c) }, cardFace(c.p, cw));
      fan.append(b);
    });
  }
  function handTap(c) {
    if (g.toBottom) { remove(c); g.library.push(c); g.toBottom--; if (!g.toBottom) startTurn(); render(); return; }
    lifted = c; render();
  }

  // The lifted card view
  const lift = h('div', { class: 'pt2-lift', hidden: true });
  el.append(lift);
  lift.addEventListener('click', e => { if (e.target === lift) { lifted = null; render(); } });
  function renderLift() {
    clear(lift);
    lift.hidden = !lifted;
    if (!lifted) return;
    const c = lifted, p = c.p;
    const w = Math.min(260, window.innerWidth - 80, Math.round((window.innerHeight - 300) / RATIO));
    const close = () => { lifted = null; render(); };
    const act = fn => () => { fn(); lifted = null; render(); };
    const playLabel = isLand(p) ? 'Play land' : isSpell(p) ? 'Cast (then to graveyard)' : 'Cast onto the battlefield';
    lift.append(h('div', { class: 'pt2-lift-inner' },
      cardFace(p, w, 'big'),
      g.turn && isLand(p) && g.landPlayed ? h('p', { class: 'pt2-lift-note' }, 'You’ve already played a land this turn.') : null,
      g.turn ? h('button', { class: 'btn primary block', onclick: act(() => play(c)) }, playLabel) : null,
      h('div', { class: 'pt2-two' },
        h('button', { class: 'btn', onclick: () => { const list = g.hand.map(x => x.p); const i = g.hand.indexOf(c); close(); openCardDetail({ list, index: i }); } }, 'View details'),
        g.turn ? h('button', { class: 'btn', onclick: () => moreSheet(c) }, 'More…') : null),
      h('button', { class: 'btn block pt2-back', onclick: close }, 'Back to hand')));
  }
  function moreSheet(c) {
    openSheet((b, s) => {
      b.append(h('h2', { class: 'sheet-title' }, displayName(c.p)));
      for (const [label, fn] of [
        ['Discard', () => { remove(c); g.grave.push(c); }],
        ['Put on top of library', () => { remove(c); g.library.unshift(c); }],
        ['Put on bottom of library', () => { remove(c); g.library.push(c); }],
      ]) b.append(h('button', { class: 'btn block', onclick: () => { s.close(); fn(); lifted = null; render(); } }, label));
    });
  }

  // Sheets for battlefield, command zone and graveyard
  const sheetHead = (c, sub) => h('div', { class: 'as-head' },
    h('div', { class: 'as-thumb' }, cardFace(c.p, 54)),
    h('div', { class: 'grow' }, h('div', { class: 'as-name' }, displayName(c.p)), h('div', { class: 'muted' }, sub || c.p.O.t)));
  const actionSheet = (c, sub, actions) => openSheet((b, s) => {
    b.append(sheetHead(c, sub));
    for (const [label, fn, cls] of actions) if (label) b.append(h('button', { class: 'btn block ' + (cls || ''), onclick: () => { s.close(); fn(); render(); } }, label));
    b.append(h('button', { class: 'btn block', onclick: () => { s.close(); openCardDetail({ list: [c.p], index: 0 }); } }, 'View details'));
  });
  function permSheet(c) {
    actionSheet(c, null, [
      [c.tapped ? 'Untap' : 'Tap', () => { c.tapped = !c.tapped; }, 'primary'],
      [c.cmd ? 'Return to command zone (tax +2)' : null, () => toCommandZone(c)],
      ['Return to hand', () => { remove(c); c.tapped = false; g.hand.push(c); }],
      ['Put into graveyard', () => { remove(c); c.tapped = false; g.grave.push(c); }],
    ]);
  }
  function commandZoneTap() {
    if (!g.command.length) { toast('Your commander isn’t in the command zone', false); return; }
    if (!g.turn) { openCardDetail({ list: g.command.map(c => c.p), index: 0 }); return; }
    if (g.command.length === 1) return commandSheet(g.command[0]);
    openSheet((b, s) => {
      b.append(h('h2', { class: 'sheet-title' }, 'Command zone'));
      for (const c of g.command) b.append(h('button', { class: 'list-row', onclick: () => { s.close(); commandSheet(c); } },
        h('span', { class: 'grow' }, displayName(c.p), c.tax ? h('span', { class: 'muted' }, `  tax +${c.tax}`) : null)));
    });
  }
  function commandSheet(c) {
    const cost = c.p.O.mv + c.tax;
    actionSheet(c, `Costs ${cost} mana${c.tax ? ` including ${c.tax} commander tax` : ''}`, [['Cast commander', () => castCommander(c), 'primary']]);
  }
  function openGraveyard() {
    if (!g.grave.length) { toast('Your graveyard is empty', false); return; }
    openSheet((b, s) => {
      b.append(h('h2', { class: 'sheet-title' }, `Graveyard · ${g.grave.length}`),
        h('div', { class: 'pt2-gy' }, g.grave.slice().reverse().map(c => h('button', { class: 'pt2-gy-card', onclick: () => { s.close(); graveSheet(c); } }, cardFace(c.p, 76)))));
    }, { tall: g.grave.length > 8 });
  }
  function graveSheet(c) {
    actionSheet(c, 'In your graveyard', [
      ['Return to hand', () => { remove(c); g.hand.push(c); }, 'primary'],
      ['Return to the battlefield', () => { remove(c); (isLand(c.p) ? g.lands : g.perms).push(c); }],
      [c.cmd ? 'Move to command zone (tax +2)' : null, () => toCommandZone(c)],
    ]);
  }

  const onResize = () => { const fan = dock.querySelector('.pt2-fan'); if (fan) layoutFan(fan); if (lifted) renderLift(); };
  window.addEventListener('resize', onResize);
  newGame();
  const appEl = document.getElementById('app');
  nav.push({
    el,
    onShow: () => appEl.classList.add('in-playtest'),
    onHide: () => appEl.classList.remove('in-playtest'),
    destroy: () => { window.removeEventListener('resize', onResize); appEl.classList.remove('in-playtest'); },
  });
  appEl.classList.add('in-playtest');
}
