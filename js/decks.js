// Deck manager: deck list, deck detail, commander picker, basic lands, deck import/export.
import { h, clear, icon, iconButton, topBar, openSheet, toast, nav, pips, confirmSheet, shareOrDownload, pickFile, fmt, renderSymbols } from './ui.js';
import {
  D, getPrint, imageUrl, displayName, deckCommanders, deckIdentity, deckCount, deckStats, eligibility, maxCopies,
  canHavePartner, partnerOK, partnerLabel, BASICS, maskToStr, mask, TYPES,
} from './cards.js';
import { state as user, act, on, getDeck, newDeckId, getStatus } from './store.js';
import { CardBrowser } from './browser.js';
import { openCardDetail, openActionSheet } from './pages.js';
import { openSettings } from './settings.js';
import { parseAny, resolveEntries, deckText } from './io.js';
import { openPlaytest } from './playtest.js';
import { deckCombosPanel, edhrecCommanderUrl } from './combos.js';

// ---------- Deck operations (all undoable) ----------
const touch = d => { d.updated = Date.now(); };
export function addToDeck(deckId, pid) {
  const d = getDeck(deckId), p = getPrint(pid);
  if (!d || !p) return;
  const el = eligibility(d, p);
  if (!el.ok) { toast(el.why, false); return; }
  act(`Added ${displayName(p)} to ${d.name}`, { decks: [deckId] }, () => {
    const e = d.cards.find(c => c.id === pid);
    if (e) e.q++; else d.cards.push({ id: pid, q: 1 });
    touch(d);
  }, { coalesce: maxCopies(p.O) > 1 ? 'qty:' + deckId + pid : null });
  toast(`Added to ${d.name}`);
}
export function removeFromDeck(deckId, pid) {
  const d = getDeck(deckId), p = getPrint(pid);
  if (!d || !p) return;
  act(`Removed ${displayName(p)} from ${d.name}`, { decks: [deckId] }, () => {
    let i = d.cards.findIndex(c => c.id === pid);
    if (i < 0) i = d.cards.findIndex(c => { const x = getPrint(c.id); return x && x.O.id === p.O.id; });
    if (i >= 0) d.cards.splice(i, 1);
    touch(d);
  });
  toast(`Removed from ${d.name}`);
}
export function setQty(deckId, pid, q) {
  const d = getDeck(deckId), p = getPrint(pid);
  if (!d || !p) return;
  act(`${displayName(p)} ×${q} in ${d.name}`, { decks: [deckId] }, () => {
    const i = d.cards.findIndex(c => c.id === pid);
    if (q <= 0) { if (i >= 0) d.cards.splice(i, 1); }
    else if (i >= 0) d.cards[i].q = q; else d.cards.push({ id: pid, q });
    touch(d);
  }, { coalesce: 'qty:' + deckId + pid });
}
export function setCommander(deckId, slot, pid) {
  const d = getDeck(deckId), p = getPrint(pid);
  if (!d || !p) return;
  act(`${displayName(p)} is commander of ${d.name}`, { decks: [deckId] }, () => {
    d.cmd[slot] = pid;
    d.cmd = d.cmd.filter(Boolean);
    // A card can't be in the 99 and the command zone at once
    d.cards = d.cards.filter(c => { const x = getPrint(c.id); return !x || x.O.id !== p.O.id; });
    // Drop a partner that no longer pairs with the main commander
    if (d.cmd.length === 2 && !partnerOK(getPrint(d.cmd[0]).O, getPrint(d.cmd[1]).O)) d.cmd.length = 1;
    touch(d);
  });
}
export function removeCommander(deckId, slot) {
  const d = getDeck(deckId);
  if (!d) return;
  const p = getPrint(d.cmd[slot]);
  act(`Removed commander from ${d.name}`, { decks: [deckId] }, () => {
    d.cmd.splice(slot, 1);
    if (slot === 0 && d.cmd.length === 1) {
      const rest = getPrint(d.cmd[0]);
      if (!rest || !rest.O.cmd) d.cmd = []; // a Background can't lead on its own
    }
    touch(d);
  });
  toast(`Removed ${p ? displayName(p) : 'commander'}`);
}
export function createDeck(name, cmd = [], cards = []) {
  const d = { id: newDeckId(), name, cmd, cards, created: Date.now(), updated: Date.now() };
  act(`Created deck ${name}`, { decks: [d.id] }, () => { user.decks.unshift(d); });
  return d;
}

// ---------- Deck list (root of the Decks tab) ----------
export function deckListPage() {
  const list = h('div', { class: 'deck-list' });
  const render = () => {
    clear(list);
    if (!user.decks.length) {
      list.append(h('div', { class: 'empty' }, h('p', null, 'No decks yet.'), h('button', { class: 'btn primary', onclick: openNewDeck }, 'Create a deck')));
      return;
    }
    for (const d of user.decks) {
      const cmd = deckCommanders(d);
      const n = deckCount(d);
      list.append(h('button', { class: 'deck-row', onclick: () => openDeck(d.id) },
        h('div', { class: 'deck-thumbs' }, cmd.length ? cmd.map(p => h('div', { class: 'deck-thumb' }, h('img', { src: imageUrl(p, 'art_crop'), alt: '', loading: 'lazy', onerror: e => e.target.remove() }))) : h('div', { class: 'deck-thumb empty-thumb' }, icon('plus'))),
        h('div', { class: 'grow' },
          h('div', { class: 'deck-name' }, d.name),
          h('div', { class: 'muted' }, cmd.length ? cmd.map(displayName).join(' + ') : 'No commander yet'),
          h('div', { class: 'deck-sub' }, pips(maskToStr(deckIdentity(d)), 'small'), h('span', null, `${n} / 100`), n !== 100 ? h('span', { class: 'warn', title: 'A Commander deck needs exactly 100 cards' }, '⚠️') : null)),
        icon('chevron')));
    }
  };
  render();
  on(render);
  const el = h('section', { class: 'deck-page' },
    topBar({ title: 'Decks', right: [iconButton('plus', 'New deck', openNewDeck), iconButton('gear', 'Settings', () => openSettings())] }),
    h('div', { class: 'scroller' }, list));
  return { el };
}

function openNewDeck() {
  openSheet((body, s) => {
    body.append(h('h2', { class: 'sheet-title' }, 'New deck'),
      h('button', { class: 'btn primary block', onclick: () => { s.close(); const d = createDeck('New deck'); openDeck(d.id, true); } }, 'Empty deck'),
      h('button', { class: 'btn block', onclick: () => { s.close(); openImportDeck(); } }, 'Import a deck list…'));
  });
}

// ---------- Deck detail ----------
export function openDeck(deckId, focusName = false) {
  const d0 = getDeck(deckId);
  if (!d0) return;
  const nameInput = h('input', { class: 'deck-name-input', value: d0.name, 'aria-label': 'Deck name', enterkeyhint: 'done' });
  nameInput.addEventListener('change', () => {
    const d = getDeck(deckId); const v = nameInput.value.trim() || 'Untitled deck';
    if (d && v !== d.name) act(`Renamed deck to ${v}`, { decks: [deckId] }, () => { d.name = v; touch(d); }, { coalesce: 'rename:' + deckId });
  });
  nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') nameInput.blur(); });

  let browser;
  const header = h('div', { class: 'deck-header' });
  const combosPanel = deckCombosPanel(deckId);
  const renderHeader = () => {
    const d = getDeck(deckId);
    if (!d) { nav.pop(); return; }
    if (document.activeElement !== nameInput) nameInput.value = d.name;
    clear(header);
    header.append(statsPanel(d), combosPanel, commanderArea(d), basicsRow(d));
    combosPanel.refresh();
  };
  browser = new CardBrowser({
    deckId, back: () => nav.pop(), cls: 'deck-browser',
    titleEl: h('div', { class: 'deck-title' }, iconButton('playtest', 'Playtest this deck', () => openPlaytest(deckId), 'playtest-btn'), nameInput),
    extraRight: [iconButton('more', 'Deck options', () => deckMenu(deckId))],
    onRefresh: renderHeader,
    onGenericTap: () => openBasics(deckId),
  });
  browser.setHeader(header);
  nav.push(browser.page);
  if (focusName) setTimeout(() => { nameInput.focus(); nameInput.select(); }, 250);
}

function statsPanel(d) {
  const s = deckStats(d);
  const ok = s.count === 100;
  const details = h('details', { class: 'stats-more' }, h('summary', null, 'More statistics'));
  const maxCurve = Math.max(1, ...s.curve);
  details.append(
    h('div', { class: 'stat-line' }, h('strong', null, 'Types '), TYPES.filter(t => s.types[t]).map(t => `${t} ${s.types[t]}`).join(' · ') || '—'),
    h('div', { class: 'curve', 'aria-label': 'Mana curve' }, s.curve.map((n, i) => h('div', { class: 'curve-col', title: `${n} card${n === 1 ? '' : 's'} at mana value ${i}${i === 7 ? '+' : ''}` },
      h('span', { class: 'curve-n' }, n ? String(n) : ''),
      h('div', { class: 'curve-bar', style: { height: Math.round((n / maxCurve) * 48) + 'px' } }),
      h('span', { class: 'curve-x' }, i === 7 ? '7+' : String(i))))),
    h('div', { class: 'stat-line' }, h('strong', null, 'Ownership '),
      `Collection ${s.own.c} · Wishlist ${s.own.w} · Neither ${s.own.n}` + (s.own.generic ? ` · Generic basics ${s.own.generic}` : '')));
  return h('div', { class: 'stats' },
    h('div', { class: 'stat-tiles' },
      h('div', { class: 'stat-tile' + (ok ? '' : ' bad') }, h('span', { class: 'stat-v' }, `${s.count}`, h('small', null, '/100'), ok ? '' : ' ⚠️'), h('span', { class: 'stat-k' }, ok ? 'Cards' : 'Needs 100')),
      h('div', { class: 'stat-tile' }, h('span', { class: 'stat-v' }, s.avg.toFixed(2)), h('span', { class: 'stat-k' }, 'Avg mana value')),
      h('div', { class: 'stat-tile' }, h('span', { class: 'stat-v' }, pips(maskToStr(s.identity))), h('span', { class: 'stat-k' }, 'Colours')),
      h('div', { class: 'stat-tile' }, h('span', { class: 'stat-v' }, String(s.lands)), h('span', { class: 'stat-k' }, 'Lands'))),
    s.outside.length ? h('div', { class: 'warn-line' }, `⚠️ ${s.outside.length} outside the colour identity: ${s.outside.slice(0, 4).map(displayName).join(', ')}${s.outside.length > 4 ? '…' : ''}`) : null,
    s.illegal.length ? h('div', { class: 'warn-line' }, `⚠️ ${s.illegal.length} not legal in Commander: ${s.illegal.slice(0, 4).map(displayName).join(', ')}${s.illegal.length > 4 ? '…' : ''}`) : null,
    details);
}

function commanderArea(d) {
  const cmds = deckCommanders(d);
  const wrap = h('div', { class: 'commanders' + (cmds.length > 1 || (cmds[0] && canHavePartner(cmds[0].O)) ? ' two' : '') });
  const slot = (i) => {
    const p = cmds[i];
    if (!p) {
      const label = i === 0 ? 'Choose a commander' : `Add ${partnerLabel(cmds[0].O)}`;
      return h('button', { class: 'cmd-slot empty', onclick: () => openCommanderPicker(d.id, i) }, icon('plus'), h('span', null, label));
    }
    const el = h('div', { class: 'cmd-slot' },
      h('button', { class: 'cmd-img', 'aria-label': 'View ' + displayName(p), onclick: () => openCardDetail({ list: cmds, index: i, deckId: d.id }) },
        h('span', { class: 'tile-fallback' }, displayName(p)),
        imageUrl(p) ? h('img', { src: imageUrl(p), alt: displayName(p), draggable: false, onerror: e => e.target.remove() }) : null),
      h('div', { class: 'cmd-actions' },
        h('button', { class: 'btn small', onclick: () => openCommanderPicker(d.id, i) }, 'Change'),
        h('button', { class: 'btn small danger-text', onclick: () => removeCommander(d.id, i) }, 'Remove')));
    let timer;
    el.addEventListener('contextmenu', e => { e.preventDefault(); openActionSheet(p, { deckId: d.id, list: cmds, index: i }); });
    el.addEventListener('pointerdown', () => { timer = setTimeout(() => openActionSheet(p, { deckId: d.id, list: cmds, index: i }), 450); });
    ['pointerup', 'pointercancel', 'pointermove'].forEach(ev => el.addEventListener(ev, () => clearTimeout(timer)));
    return el;
  };
  wrap.append(h('h3', { class: 'section-title' }, cmds.length > 1 ? 'Commanders' : 'Commander'));
  const row = h('div', { class: 'cmd-row' }, slot(0));
  if (cmds[1] || (cmds[0] && canHavePartner(cmds[0].O))) row.append(slot(1));
  wrap.append(row);
  return wrap;
}

function basicsRow(d) {
  const n = d.cards.filter(c => c.id.startsWith('basic:')).reduce((a, c) => a + c.q, 0);
  return h('button', { class: 'list-row basics-row', onclick: () => openBasics(d.id) },
    h('span', { class: 'grow' }, 'Basic lands', h('span', { class: 'muted' }, n ? `  ${n} generic` : '  Add any number')), icon('chevron'));
}

function openBasics(deckId) {
  let unsub;
  openSheet((body) => {
    const render = () => {
      const d = getDeck(deckId);
      if (!d) return;
      clear(body);
      const m = deckIdentity(d);
      body.append(h('h2', { class: 'sheet-title' }, 'Basic lands'),
        h('p', { class: 'muted' }, 'Generic basics aren’t tied to a set or your collection. To use a specific printing, add it from the card list instead.'));
      for (const b of BASICS) {
        const id = 'basic:' + b.name;
        const allowed = !d.cmd.length || !(mask(b.c) & ~m);
        const e = d.cards.find(c => c.id === id);
        const q = e ? e.q : 0;
        if (!allowed && !q) continue;
        body.append(h('div', { class: 'list-row static' },
          pips(b.c || 'C'), h('span', { class: 'grow' }, ' ' + b.name),
          h('div', { class: 'stepper' },
            h('button', { class: 'icon-btn', 'aria-label': 'One fewer ' + b.name, disabled: !q, onclick: () => setQty(deckId, id, q - 1) }, icon('minus')),
            h('input', { class: 'qty-input', type: 'number', inputmode: 'numeric', min: 0, value: q, 'aria-label': b.name + ' count', onchange: ev => setQty(deckId, id, Math.max(0, parseInt(ev.target.value, 10) || 0)) }),
            h('button', { class: 'icon-btn', 'aria-label': 'One more ' + b.name, onclick: () => setQty(deckId, id, q + 1) }, icon('plus')))));
      }
      if (!d.cmd.length) body.append(h('p', { class: 'muted' }, 'Choose a commander to limit these to its colours.'));
    };
    render();
    unsub = on(render);
  }, { onClose: () => unsub && unsub() });
}

export function openCommanderPicker(deckId, slot, needMask = 0) {
  const d = getDeck(deckId);
  const first = slot === 1 ? getPrint(d.cmd[0]) : null;
  const lock = first
    ? { label: `Pairs with ${displayName(first)}`, oracle: o => partnerOK(first.O, o) && o.lg !== 'banned' }
    : needMask
      ? { label: `Commander with ${maskToStr(needMask)} in its colours`, oracle: o => !!o.cmd && (o.im & needMask) === needMask }
      : { label: 'Can be your commander', oracle: o => !!o.cmd };
  const browser = new CardBrowser({
    title: first ? `Choose ${partnerLabel(first.O)}` : 'Choose commander',
    back: () => nav.pop(), lock, pickLabel: 'Choose as commander',
    onTap: p => { setCommander(deckId, slot, p.id); nav.pop(); toast(`${displayName(p)} is now the commander`); },
  });
  nav.push(browser.page);
}

function deckMenu(deckId) {
  openSheet((body, s) => {
    const d = getDeck(deckId);
    const cmdO = deckCommanders(d).map(p => p.O);
    body.append(h('h2', { class: 'sheet-title' }, d.name),
      cmdO.length ? h('a', { class: 'btn block', href: edhrecCommanderUrl(cmdO), target: '_blank', rel: 'noopener', onclick: () => s.close() }, 'View commander on EDHREC ', icon('external')) : null,
      h('button', { class: 'btn block', onclick: async () => { s.close(); await shareOrDownload(fileName(d.name) + '.txt', deckText(d)); } }, 'Export deck list'),
      h('button', { class: 'btn block', onclick: async () => { s.close(); try { await navigator.clipboard.writeText(deckText(d)); toast('Deck list copied', false); } catch { toast('Couldn’t copy', false); } } }, 'Copy deck list'),
      h('button', { class: 'btn block', onclick: () => { s.close(); const c = JSON.parse(JSON.stringify(d)); createDeck(d.name + ' (copy)', c.cmd, c.cards); toast('Deck duplicated'); } }, 'Duplicate deck'),
      h('button', { class: 'btn block danger', onclick: async () => {
        s.close();
        if (await confirmSheet(`Delete “${d.name}”? You can undo this from Settings.`, 'Delete deck', true)) {
          nav.pop();
          act(`Deleted deck ${d.name}`, { decks: [deckId] }, () => { user.decks = user.decks.filter(x => x.id !== deckId); });
          toast('Deck deleted');
        }
      } }, 'Delete deck'));
  });
}
const fileName = s => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'deck';

// ---------- Deck import ----------
function openImportDeck() {
  openSheet((body, s) => {
    const name = h('input', { type: 'text', placeholder: 'Deck name', value: '' });
    const ta = h('textarea', { rows: 9, placeholder: 'Commander\n1 Omo, Queen of Vesuva (M3C) 2\n\nDeck\n1 Sol Ring (C21) 263\n30 Forest' });
    const status = h('p', { class: 'muted' });
    body.append(h('h2', { class: 'sheet-title' }, 'Import a deck list'),
      h('label', { class: 'field' }, h('span', null, 'Name'), name),
      h('label', { class: 'field' }, h('span', null, 'Paste a list (Moxfield, Archidekt and most sites export this format)'), ta),
      h('button', { class: 'btn block', onclick: async () => { const f = await pickFile('.txt,.csv,.dek,text/*'); if (f) { ta.value = f.text; if (!name.value) name.value = f.name.replace(/\.\w+$/, ''); } } }, 'Choose a file…'),
      status,
      h('button', { class: 'btn primary block', onclick: async () => {
        const entries = parseAny(ta.value);
        if (!entries.length) { status.textContent = 'No cards found in that text.'; return; }
        status.textContent = 'Matching cards…';
        const r = await resolveEntries(entries, (i, n) => { status.textContent = `Matching cards… ${i} of ${n}`; });
        const cmd = [], cards = [];
        for (const { p, e } of r.found) {
          if (e.section === 'commander' && cmd.length < 2 && !cmd.includes(p.id)) { cmd.push(p.id); continue; }
          let id = p.id;
          if (p.O.bs && !e.set) id = 'basic:' + p.O.n; // "30 Forest" with no set → generic basic
          const ex = cards.find(c => c.id === id);
          if (ex) ex.q += e.q; else cards.push({ id, q: e.q });
        }
        const d = createDeck(name.value.trim() || 'Imported deck', cmd, cards);
        s.close();
        openDeck(d.id);
        if (r.missing.length) showMissing(r.missing);
        else toast(`Imported ${r.found.length} lines`);
      } }, 'Import'));
  }, { tall: true });
}

export function showMissing(missing) {
  openSheet(body => {
    body.append(h('h2', { class: 'sheet-title' }, `${missing.length} ${missing.length === 1 ? 'line' : 'lines'} not matched`),
      h('p', { class: 'muted' }, 'These couldn’t be found in the card data. Check the spelling or set code.'),
      h('div', { class: 'missing-list' }, missing.slice(0, 200).map(e => h('div', null, e.line || e.name))));
  });
}
