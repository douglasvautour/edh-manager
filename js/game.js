// Life counter for 2–6 players sharing one phone in the middle of the table,
// with commander damage, poison, and results saved to the chosen deck's statistics.
import { h, clear, icon, topBar, segmented, chip, openSheet, toast, nav, confirmSheet, fmt } from './ui.js';
import { state as user, on, emit, markDirty, getDeck } from './store.js';
import { deckCommanders, displayName, deckCount } from './cards.js';

const START_LIVES = [[20, '20'], [30, '30'], [40, '40']];
export const END_CAUSES = ['Combat damage', 'Commander damage', 'Poison', 'Combo', 'Alternate win', 'Concession', 'Other'];
const CMD_LETHAL = 21, POISON_LETHAL = 10;

// Seats go clockwise around the phone. rot = which way the panel faces.
const LAYOUTS = {
  2: { cols: 1, rows: 2, cells: [{ c: '1', r: '1', rot: 180, label: 'Top' }, { c: '1', r: '2', rot: 0, label: 'Bottom' }] },
  3: { cols: 2, rows: 2, cells: [{ c: '1', r: '1', rot: 90, label: 'Left' }, { c: '2', r: '1', rot: -90, label: 'Right' }, { c: '1 / span 2', r: '2', rot: 0, label: 'Bottom' }] },
  4: { cols: 2, rows: 2, cells: [{ c: '1', r: '1', rot: 90, label: 'Left, top' }, { c: '2', r: '1', rot: -90, label: 'Right, top' }, { c: '2', r: '2', rot: -90, label: 'Right, bottom' }, { c: '1', r: '2', rot: 90, label: 'Left, bottom' }] },
  5: { cols: 2, rows: 3, cells: [{ c: '1', r: '1', rot: 90, label: 'Left, top' }, { c: '2', r: '1', rot: -90, label: 'Right, top' }, { c: '2', r: '2', rot: -90, label: 'Right, bottom' }, { c: '1 / span 2', r: '3', rot: 0, label: 'Bottom' }, { c: '1', r: '2', rot: 90, label: 'Left, bottom' }] },
  6: { cols: 2, rows: 3, cells: [{ c: '1', r: '1', rot: 90, label: 'Left, top' }, { c: '2', r: '1', rot: -90, label: 'Right, top' }, { c: '2', r: '2', rot: -90, label: 'Right, middle' }, { c: '2', r: '3', rot: -90, label: 'Right, bottom' }, { c: '1', r: '3', rot: 90, label: 'Left, bottom' }, { c: '1', r: '2', rot: 90, label: 'Left, middle' }] },
};
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const mins = ms => Math.max(1, Math.round(ms / 60000));
const clock = ms => { const s = Math.floor(ms / 1000), m = Math.floor(s / 60), hh = Math.floor(m / 60); return hh ? `${hh}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };

function save() { markDirty('game'); }
function saveGames() { markDirty('games'); }

// ---------- Game rules helpers ----------
function sources(g, i) { // commanders that can damage player i
  const out = [];
  g.players.forEach((p, j) => {
    if (j === i) return;
    const n = p.partner ? 2 : 1;
    for (let k = 0; k < n; k++) out.push({ key: `${j}:${k}`, from: j, k, label: p.partner ? `${p.name} · commander ${k + 1}` : p.name });
  });
  return out;
}
function maxCmd(p) { return Math.max(0, ...Object.values(p.cmd)); }
function lethalReason(p) {
  const worst = Object.entries(p.cmd).find(([, v]) => v >= CMD_LETHAL);
  if (worst) return 'Commander damage';
  if (p.poison >= POISON_LETHAL) return 'Poison';
  if (p.life <= 0) return 'Life';
  return null;
}
function alive(g) { return g.players.filter(p => !p.out); }

function markOut(g, i) {
  const p = g.players[i];
  if (p.out) return;
  p.cause = lethalReason(p) || 'Life';
  p.lifeBefore = p.life;
  p.place = alive(g).length;
  p.out = true;
  p.life = 0;
  p.outAt = Date.now();
  if (alive(g).length === 1) { const w = alive(g)[0]; w.place = 1; g.finishedAt = Date.now(); g.lastCause = p.cause; }
  save();
}
function bringBack(g, i) {
  const p = g.players[i];
  if (!p.out) return;
  const place = p.place;
  p.out = false; p.place = null; p.life = Math.max(1, p.lifeBefore || 1); p.cause = null;
  // Anyone placed better than this player moves down one place again
  g.players.forEach(q => { if (q.out && q.place && q.place < place) q.place++; });
  g.players.forEach(q => { if (!q.out) q.place = null; });
  g.finishedAt = null;
  save();
}

// ---------- Game tab page ----------
let pageRef = null;
export async function playDeck(deckId) {
  if (user.game) {
    nav.show('game');
    toast('A game is already in progress. End it to start a new one.', false);
    return;
  }
  pageRef && (pageRef.pendingDeck = deckId);
  if (nav.current === 'game') pageRef.onShow(); else nav.show('game');
}

export function gamePage() {
  const el = h('section', { class: 'game-page' });
  const page = {
    el,
    onShow() { page.visible = true; render(); },
    onHide() { page.visible = false; document.getElementById('app').classList.remove('in-game'); releaseWake(); },
  };
  pageRef = page;

  let tableApi = null;
  function render() {
    clear(el);
    tableApi && tableApi.destroy(); tableApi = null;
    const app = document.getElementById('app');
    if (user.game) {
      app.classList.add('in-game');
      tableApi = buildTable(el, () => render());
      keepAwake();
    } else {
      app.classList.remove('in-game');
      releaseWake();
      const preset = page.pendingDeck; page.pendingDeck = null;
      el.append(buildSetup(preset, () => render()));
    }
  }
  on(d => { if (page.visible && d && d.type === 'game-reset') render(); });
  return page;
}

// Keep the screen on during a game
let wake = null;
async function keepAwake() { try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { /* not supported */ } }
function releaseWake() { if (wake) { wake.release().catch(() => {}); wake = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && document.getElementById('app').classList.contains('in-game')) keepAwake(); });

// No pinch or double-tap zoom while a game is on screen (Safari)
const inGame = () => document.getElementById('app').classList.contains('in-game');
['gesturestart', 'gesturechange'].forEach(ev => document.addEventListener(ev, e => { if (inGame()) e.preventDefault(); }, { passive: false }));
document.addEventListener('dblclick', e => { if (inGame()) e.preventDefault(); }, { passive: false });
document.addEventListener('touchend', (() => { let last = 0; return e => { if (!inGame() || !e.target.closest('.zone, .step')) return; const now = Date.now(); if (now - last < 350) e.preventDefault(); last = now; }; })(), { passive: false });

// ---------- Setup ----------
function buildSetup(presetDeck, onStart) {
  const last = user.settings.lastSetup || {};
  const st = {
    deckId: presetDeck || (last.deckId && getDeck(last.deckId) ? last.deckId : (user.decks[0] && user.decks[0].id) || null),
    count: last.count || 4,
    names: (last.names || []).slice(),
    partners: (last.partners || []).slice(),
    me: last.me != null ? last.me : 0,
    startLife: last.startLife || 40,
  };
  const body = h('div', { class: 'scroller form' });
  const render = () => {
    clear(body);
    const d = st.deckId ? getDeck(st.deckId) : null;
    const cmd = d ? deckCommanders(d) : [];
    body.append(
      h('h3', { class: 'section-title' }, 'Your deck'),
      h('button', { class: 'list-row', onclick: chooseDeck },
        h('span', { class: 'grow' }, d ? h('strong', null, d.name) : 'No deck (results won’t be saved)',
          d ? h('span', { class: 'muted block-line' }, `${cmd.length ? cmd.map(displayName).join(' + ') : 'No commander'} · ${deckCount(d)} cards`) : null),
        icon('chevron')),
      h('h3', { class: 'section-title' }, 'Players'),
      segmented([[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']], st.count, v => { st.count = v; if (st.me >= v) st.me = 0; render(); }),
      h('p', { class: 'muted small' }, 'Type everyone’s name, including yours, and tap “Me” on your own row. Seats go clockwise around the phone.'));
    const L = LAYOUTS[st.count];
    for (let i = 0; i < st.count; i++) {
      const input = h('input', { class: 'name-input', value: st.names[i] || '', placeholder: `Player ${i + 1}`, autocapitalize: 'words', autocomplete: 'off', oninput: e => { st.names[i] = e.target.value; } });
      body.append(h('div', { class: 'seat-row' },
        h('span', { class: 'seat-label' }, L.cells[i].label),
        input,
        chip('Me', st.me === i, () => { st.me = i; render(); }, 'small-chip'),
        chip('Partner', !!st.partners[i], () => { st.partners[i] = !st.partners[i]; render(); }, 'small-chip')));
    }
    body.append(
      h('h3', { class: 'section-title' }, 'Starting life'),
      segmented(START_LIVES, st.startLife, v => { st.startLife = v; }),
      h('button', { class: 'btn primary block start-btn', onclick: start }, 'Start game'));
  };
  function chooseDeck() {
    openSheet((sb, s) => {
      sb.append(h('h2', { class: 'sheet-title' }, 'Which deck are you playing?'));
      for (const d of user.decks) {
        sb.append(h('button', { class: 'list-row' + (d.id === st.deckId ? ' selected' : ''), onclick: () => { st.deckId = d.id; s.close(); render(); } },
          h('span', { class: 'grow' }, d.name, h('span', { class: 'muted' }, '  ' + deckCommanders(d).map(displayName).join(' + '))), d.id === st.deckId ? icon('check') : null));
      }
      sb.append(h('button', { class: 'list-row', onclick: () => { st.deckId = null; s.close(); render(); } }, h('span', { class: 'grow muted' }, 'No deck (don’t save results)')));
    });
  }
  function start() {
    const players = [];
    for (let i = 0; i < st.count; i++) {
      players.push({ name: (st.names[i] || '').trim() || `Player ${i + 1}`, partner: !!st.partners[i], life: st.startLife, poison: 0, cmd: {}, out: false, place: null });
    }
    user.settings.lastSetup = { deckId: st.deckId, count: st.count, names: st.names.slice(0, 6), partners: st.partners.slice(0, 6), me: st.me, startLife: st.startLife };
    markDirty('settings');
    user.game = { id: 'g' + Date.now().toString(36), deckId: st.deckId, start: Date.now(), startLife: st.startLife, me: st.me, players };
    save();
    onStart();
  }
  render();
  return h('div', { class: 'setup' }, topBar({ title: 'New game' }), body);
}

// ---------- Table ----------
function buildTable(root, rerenderPage) {
  const g = user.game;
  const L = LAYOUTS[g.players.length];
  const table = h('div', { class: 'table', style: { gridTemplateColumns: `repeat(${L.cols}, 1fr)`, gridTemplateRows: `repeat(${L.rows}, 1fr)` } });
  const panels = [];
  const deltas = g.players.map(() => ({ v: 0, t: null }));

  g.players.forEach((p, i) => {
    const cell = L.cells[i];
    const lifeEl = h('div', { class: 'life' });
    const nameBtn = h('button', { class: 'pname-btn', onclick: () => openPlayer(i) });
    const marks = h('div', { class: 'marks' });
    const deltaEl = h('span', { class: 'delta' });
    const outBtn = h('button', { class: 'btn small out-btn', onclick: () => openPlayer(i, true) }, 'Out?');
    const minus = h('div', { class: 'zone minus', 'aria-label': `Lower ${p.name}’s life` }, '−');
    const plus = h('div', { class: 'zone plus', 'aria-label': `Raise ${p.name}’s life` }, '+');
    const inner = h('div', { class: 'rot' }, minus, plus, h('div', { class: 'pl-center' }, deltaEl, nameBtn, lifeEl, marks, outBtn));
    const panel = h('div', { class: 'pl', style: { gridColumn: cell.c, gridRow: cell.r } }, inner);
    panel.dataset.rot = cell.rot;
    bindHold(minus, n => change(i, -n));
    bindHold(plus, n => change(i, n));
    table.append(panel);
    panels.push({ panel, inner, lifeEl, nameBtn, marks, deltaEl, outBtn, minus, plus, rot: cell.rot });
  });

  const timeEl = h('span', { class: 'hub-time' });
  const hub = h('button', { class: 'hub', 'aria-label': 'Game menu', onclick: openMenu }, h('span', { class: 'hub-icon' }, '☰'), timeEl);
  table.append(hub);
  root.append(table);

  function sizePanels() {
    for (const x of panels) {
      const r = x.panel.getBoundingClientRect();
      const side = Math.abs(x.rot) === 90;
      x.inner.style.width = (side ? r.height : r.width) + 'px';
      x.inner.style.height = (side ? r.width : r.height) + 'px';
      x.inner.style.transform = `translate(-50%, -50%) rotate(${x.rot}deg)`;
    }
  }
  const ro = new ResizeObserver(sizePanels);
  ro.observe(table);

  function update() {
    g.players.forEach((p, i) => {
      const x = panels[i];
      x.panel.classList.toggle('dead', !!p.out);
      x.lifeEl.textContent = String(p.life);
      clear(x.nameBtn).append(h('span', null, p.name), icon('chevron'));
      clear(x.marks);
      const mc = maxCmd(p);
      if (mc) x.marks.append(h('span', { class: 'mark' + (mc >= CMD_LETHAL ? ' bad' : mc >= 15 ? ' warn' : '') }, '⚔ ' + mc));
      if (p.poison) x.marks.append(h('span', { class: 'mark' + (p.poison >= POISON_LETHAL ? ' bad' : p.poison >= 7 ? ' warn' : '') }, '☠ ' + p.poison));
      if (p.out) x.marks.append(h('span', { class: 'mark' }, `Out · ${ordinal(p.place)}`));
      if (!p.out && p.place === 1) x.marks.append(h('span', { class: 'mark win' }, 'Winner'));
      x.outBtn.hidden = p.out || !lethalReason(p);
      x.minus.hidden = x.plus.hidden = !!p.out;
    });
  }
  function showDelta(i, n) {
    const d = deltas[i];
    d.v += n;
    const el = panels[i].deltaEl;
    el.textContent = (d.v > 0 ? '+' : '') + d.v;
    el.className = 'delta show ' + (d.v < 0 ? 'neg' : 'pos');
    clearTimeout(d.t);
    d.t = setTimeout(() => { d.v = 0; el.className = 'delta'; }, 1600);
  }
  function change(i, n) {
    const p = g.players[i];
    if (p.out) return;
    p.life += n;
    showDelta(i, n);
    save();
    update();
  }

  // Damage & poison screen, turned to face that player
  let overlay = null;
  function openPlayer(i, confirmOut = false) {
    closeOverlay();
    const rot = panels[i].rot;
    const box = h('div', { class: 'ov-box' });
    overlay = h('div', { class: 'ov' }, box);
    const side = Math.abs(rot) === 90;
    const place = () => {
      const W = window.innerWidth, H = window.innerHeight;
      box.style.width = (side ? H : W) + 'px';
      box.style.height = (side ? W : H) + 'px';
      box.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    };
    place();
    let confirming = confirmOut;
    const p = g.players[i];
    const name = h('input', { class: 'ov-name', value: p.name, 'aria-label': 'Player name', autocapitalize: 'words', onchange: e => { p.name = e.target.value.trim() || p.name; e.target.value = p.name; save(); update(); } });
    const lifeEl = h('span', { class: 'ov-life' });
    const outBtnWrap = h('span');
    const confirmEl = h('div');
    box.append(h('div', { class: 'ov-head' }, name, lifeEl, outBtnWrap, h('button', { class: 'btn small primary', onclick: closeOverlay }, 'Done')), confirmEl);
    const cells = [];
    const grid = h('div', { class: 'cd-grid' });
    for (const s of sources(g, i)) {
      const src = g.players[s.from];
      const c = cdCell(`From ${s.label}`, src.out ? 'out of the game' : '', delta => {
        const v = p.cmd[s.key] || 0, nv = Math.max(0, v + delta);
        if (nv === v) return;
        p.cmd[s.key] = nv;
        if (!p.out) { p.life -= (nv - v); showDelta(i, -(nv - v)); }
        save(); update(); refresh();
      });
      c.get = () => p.cmd[s.key] || 0; c.kind = 'cmd';
      cells.push(c); grid.append(c.el);
    }
    const pc = cdCell('Poison ☠', `${POISON_LETHAL} and you’re out`, delta => {
      const nv = Math.max(0, p.poison + delta); if (nv === p.poison) return; p.poison = nv; save(); update(); refresh();
    });
    pc.get = () => p.poison; pc.kind = 'poison';
    cells.push(pc); grid.append(pc.el);
    box.append(grid);

    function refresh() {
      lifeEl.textContent = `${p.life} life`;
      clear(outBtnWrap).append(p.out
        ? h('button', { class: 'btn small', onclick: () => { bringBack(g, i); update(); refresh(); } }, 'Bring back')
        : h('button', { class: 'btn small danger', onclick: () => { confirming = true; refresh(); } }, 'Mark as out'));
      for (const c of cells) {
        const v = c.get();
        const bad = c.kind === 'cmd' ? (v >= CMD_LETHAL ? 'bad' : v >= 15 ? 'warn' : '') : (v >= POISON_LETHAL ? 'bad' : v >= 7 ? 'warn' : '');
        c.set(v, bad);
      }
      clear(confirmEl);
      const reason = lethalReason(p);
      if (!p.out && (confirming || reason)) {
        const placeN = alive(g).length;
        const why = reason === 'Commander damage' ? `${CMD_LETHAL} commander damage from one commander. `
          : reason === 'Poison' ? `${POISON_LETHAL} poison counters. ` : reason === 'Life' ? 'Life is at 0. ' : '';
        confirmEl.append(h('div', { class: 'ov-confirm' },
          h('span', { class: 'grow' }, `${why}Mark ${p.name} as out? Their life goes to 0 and they finish ${ordinal(placeN)}.`),
          confirming ? h('button', { class: 'btn small', onclick: () => { confirming = false; refresh(); } }, 'Cancel') : null,
          h('button', { class: 'btn small primary danger', onclick: () => {
            markOut(g, i); update(); closeOverlay();
            if (alive(g).length <= 1) setTimeout(() => openEndGame(), 300);
          } }, 'Mark as out')));
      }
    }
    refresh();
    overlay.place = place;
    root.append(overlay);
  }
  function closeOverlay() { if (overlay) { overlay.remove(); overlay = null; } }
  const onResize = () => { if (overlay) overlay.place(); };
  window.addEventListener('resize', onResize);

  function openMenu() {
    openSheet((b, s) => {
      b.append(h('h2', { class: 'sheet-title' }, `Game · ${clock(Date.now() - g.start)}`),
        h('button', { class: 'btn primary block', onclick: () => { s.close(); openEndGame(); } }, 'End game'),
        h('button', { class: 'btn block', onclick: () => { s.close(); nav.show('db'); } }, 'Go to Cards & Decks (game keeps going)'),
        h('button', { class: 'btn block', onclick: async () => {
          s.close();
          if (await confirmSheet('Start this game over with the same players? Life, damage and poison reset.', 'Restart')) {
            g.players.forEach(p => { p.life = g.startLife; p.poison = 0; p.cmd = {}; p.out = false; p.place = null; p.cause = null; });
            g.start = Date.now(); g.finishedAt = null; save(); update();
          }
        } }, 'Restart with same players'),
        h('button', { class: 'btn block danger', onclick: async () => {
          s.close();
          if (await confirmSheet('Discard this game? Nothing will be saved.', 'Discard', true)) { user.game = null; save(); rerenderPage(); }
        } }, 'Discard game'));
    });
  }

  function openEndGame() {
    const me = g.players[g.me];
    const end = g.finishedAt || Date.now();
    const deck = g.deckId ? getDeck(g.deckId) : null;
    // What we can tell from the game
    let place = me.place || (alive(g).length === 1 && !me.out ? 1 : null);
    let cause = null;
    if (me.out) cause = me.cause === 'Life' ? null : me.cause;
    else if (place === 1 && g.lastCause && g.lastCause !== 'Life') cause = g.lastCause;
    let notes = '';
    openSheet((b, s) => {
      const render = () => {
        clear(b);
        b.append(h('h2', { class: 'sheet-title' }, `End game · ${mins(end - g.start)} min`),
          h('h3', { class: 'section-title' }, `Where did ${me.name} finish?`),
          segmented(g.players.map((_, k) => [k + 1, ordinal(k + 1)]), place, v => { place = v; render(); }),
          h('h3', { class: 'section-title' }, place === 1 ? 'How did you win?' : 'How did the game end for you?'),
          h('div', { class: 'chips' }, END_CAUSES.map(c => chip(c, cause === c, () => { cause = cause === c ? null : c; render(); }))),
          me.out && me.cause === 'Life' && !cause ? h('p', { class: 'muted small' }, 'Your life reached 0 — pick what did it.') : null,
          h('label', { class: 'field' }, h('span', null, 'Notes (optional)'), h('textarea', { rows: 2, oninput: e => { notes = e.target.value; } }, notes)),
          deck ? h('button', { class: 'btn primary block', disabled: !place, onclick: () => {
            user.games.unshift({ id: g.id, deckId: deck.id, date: g.start, minutes: mins(end - g.start), players: g.players.length, place, win: place === 1, cause, notes: notes.trim(), names: g.players.map(p => p.name) });
            saveGames();
            user.game = null; save();
            s.close();
            emit({ type: 'game-reset' });
            toast(`Saved to ${deck.name}`, false);
          } }, `Save to ${deck.name}`) : h('button', { class: 'btn primary block', onclick: () => { user.game = null; save(); s.close(); emit({ type: 'game-reset' }); } }, 'Finish (no deck chosen, nothing saved)'),
          !place && deck ? h('p', { class: 'muted small' }, 'Choose where you finished to save.') : null,
          h('button', { class: 'btn block', onclick: () => s.close() }, 'Keep playing'));
      };
      render();
    }, { tall: true });
  }

  const tick = setInterval(() => { timeEl.textContent = clock((g.finishedAt || Date.now()) - g.start); }, 1000);
  timeEl.textContent = clock(Date.now() - g.start);
  update();
  requestAnimationFrame(sizePanels);
  return { destroy() { clearInterval(tick); ro.disconnect(); window.removeEventListener('resize', onResize); closeOverlay(); } };
}

function cdCell(title, sub, onDelta) {
  const btn = (label, d) => {
    const b = h('button', { class: 'icon-btn step', 'aria-label': label }, d < 0 ? '−' : '+');
    bindHold(b, n => onDelta(d * (n >= 10 ? 5 : 1)), 600);
    return b;
  };
  const qty = h('span', { class: 'qty' });
  const el = h('div', { class: 'cd-cell' },
    h('div', { class: 'who' }, title, sub ? h('small', null, sub) : null),
    h('div', { class: 'stepper' }, btn('Less', -1), qty, btn('More', 1)));
  return { el, set(v, cls) { qty.textContent = String(v); qty.className = 'qty ' + cls; } };
}

// Tap = 1, hold = 10 (repeating). Works with touch and mouse.
function bindHold(el, fn, delay = 500) {
  let timer = null, fired = false, x0 = 0, y0 = 0, active = false;
  el.style.touchAction = 'manipulation';
  el.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    active = true; fired = false; x0 = e.clientX; y0 = e.clientY;
    el.classList.add('pressed');
    const repeat = () => { if (!el.isConnected) { active = false; return; } fired = true; fn(10); timer = setTimeout(repeat, 450); };
    timer = setTimeout(repeat, delay);
  });
  const end = (apply) => {
    if (!active) return;
    active = false; clearTimeout(timer); el.classList.remove('pressed');
    if (apply && !fired) fn(1);
  };
  el.addEventListener('pointerup', () => end(true));
  el.addEventListener('pointercancel', () => end(false));
  el.addEventListener('pointerleave', () => end(false));
  el.addEventListener('pointermove', e => { if (active && (Math.abs(e.clientX - x0) > 20 || Math.abs(e.clientY - y0) > 20)) end(false); });
  el.addEventListener('contextmenu', e => e.preventDefault());
}

// ---------- Deck statistics ----------
export function deckGamesPanel(deckId, onPlay) {
  const games = user.games.filter(x => x.deckId === deckId);
  const wins = games.filter(x => x.win).length;
  const placed = games.filter(x => x.place);
  const timed = games.filter(x => x.minutes);
  const avgPlace = placed.length ? placed.reduce((a, x) => a + x.place, 0) / placed.length : 0;
  const avgMin = timed.length ? Math.round(timed.reduce((a, x) => a + x.minutes, 0) / timed.length) : 0;
  const winCauses = {};
  games.filter(x => x.win && x.cause).forEach(x => { winCauses[x.cause] = (winCauses[x.cause] || 0) + 1; });
  const tile = (v, k) => h('div', { class: 'stat-tile' }, h('span', { class: 'stat-v' }, v), h('span', { class: 'stat-k' }, k));
  const recent = h('details', { class: 'stats-more' }, h('summary', null, `Recent games (${games.length})`));
  for (const x of games.slice(0, 30)) {
    const result = x.place ? h('span', null, h('strong', null, ordinal(x.place)), ` of ${x.players}`) : h('strong', null, x.win ? 'Won' : 'Lost');
    const when = new Date(x.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    recent.append(h('button', { class: 'game-row', onclick: () => openGameForm(deckId, x) },
      h('span', { class: 'grow' }, result, x.cause ? ` · ${x.cause}` : '',
        h('small', null, [when, x.minutes ? `${x.minutes} min` : null, x.manual ? 'added by hand' : null, x.notes || null].filter(Boolean).join(' · '))),
      icon('chevron')));
  }
  return h('div', { class: 'stats games-panel' },
    h('div', { class: 'games-head' }, h('strong', { class: 'grow' }, 'Games'),
      h('button', { class: 'btn small', onclick: () => openGameForm(deckId) }, 'Add result'),
      h('button', { class: 'btn small primary', onclick: onPlay }, 'Play this deck')),
    games.length ? [
      h('div', { class: 'stat-tiles' }, tile(String(games.length), 'Played'), tile(String(wins), 'Wins'),
        tile(Math.round(wins / games.length * 100) + '%', 'Win rate'), tile(placed.length ? avgPlace.toFixed(1) : '–', 'Avg finish')),
      Object.keys(winCauses).length ? h('div', { class: 'stat-line' }, h('strong', null, 'Wins by '), Object.entries(winCauses).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(' · ')) : null,
      timed.length ? h('div', { class: 'stat-line' }, h('strong', null, 'Average game '), `${avgMin} min`) : null,
      recent,
    ] : h('p', { class: 'muted small' }, 'No games yet. Tap “Play this deck” to use the life counter, or “Add result” for a game you tracked somewhere else.'));
}

// Add or edit a game result by hand (e.g. a game tracked with someone else's life counter)
export function openGameForm(deckId, existing) {
  const deck = getDeck(deckId);
  const today = new Date();
  const x = existing ? { ...existing } : {
    id: 'm' + Date.now().toString(36), deckId, date: today.getTime(), minutes: null,
    players: (user.settings.lastSetup && user.settings.lastSetup.count) || 4, place: 1, win: true, cause: null, notes: '', manual: true,
  };
  const toInput = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  openSheet((b, s) => {
    const render = () => {
      clear(b);
      b.classList.add('form-sheet');
      const places = [];
      for (let k = 2; k <= x.players; k++) places.push([k, ordinal(k)]);
      places.push([0, 'Not sure']);
      b.append(h('h2', { class: 'sheet-title' }, existing ? 'Edit game' : `Add a game · ${deck ? deck.name : ''}`),
        h('label', { class: 'field' }, h('span', null, 'Date'), h('input', { type: 'date', value: toInput(x.date), max: toInput(Date.now()), onchange: e => {
          const [yy, mm, dd] = e.target.value.split('-').map(Number); if (yy) x.date = new Date(yy, mm - 1, dd, 12).getTime();
        } })),
        h('h3', { class: 'section-title' }, 'Result'),
        segmented([[true, 'Won'], [false, 'Lost']], x.win, v => { x.win = v; x.place = v ? 1 : null; render(); }),
        h('h3', { class: 'section-title' }, 'Players'),
        segmented([[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']], x.players, v => { x.players = v; if (x.place && x.place > v) x.place = null; render(); }),
        x.win ? null : h('h3', { class: 'section-title' }, 'Where did you finish?'),
        x.win ? null : segmented(places, x.place || 0, v => { x.place = v || null; }, 'small wrap'),
        h('h3', { class: 'section-title' }, x.win ? 'How did you win?' : 'How did the game end for you?'),
        h('div', { class: 'chips' }, END_CAUSES.map(c => chip(c, x.cause === c, () => { x.cause = x.cause === c ? null : c; render(); }))),
        h('label', { class: 'field' }, h('span', null, 'Game length in minutes (optional)'),
          h('input', { type: 'number', inputmode: 'numeric', min: 1, value: x.minutes || '', oninput: e => { x.minutes = parseInt(e.target.value, 10) || null; } })),
        h('label', { class: 'field' }, h('span', null, 'Notes (optional)'), h('textarea', { rows: 2, oninput: e => { x.notes = e.target.value; } }, x.notes || '')),
        h('button', { class: 'btn primary block', onclick: () => {
          if (x.win) x.place = 1;
          x.notes = (x.notes || '').trim();
          const i = user.games.findIndex(y => y.id === x.id);
          if (i >= 0) user.games[i] = x; else { user.games.unshift(x); user.games.sort((p, q) => q.date - p.date); }
          markDirty('games'); emit({ type: 'games' }); s.close();
          toast(existing ? 'Game updated' : 'Game added', false);
        } }, existing ? 'Save changes' : 'Add game'),
        existing ? h('button', { class: 'btn block danger', onclick: async () => {
          s.close();
          if (await confirmSheet('Delete this game from the statistics?', 'Delete', true)) {
            user.games = user.games.filter(y => y.id !== x.id); markDirty('games'); emit({ type: 'games' }); toast('Game deleted', false);
          }
        } }, 'Delete game') : null);
    };
    render();
  }, { tall: true });
}
