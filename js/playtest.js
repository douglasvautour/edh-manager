// Playtest: shuffle the deck (the 99, not the commander) and look at a random opening hand of 7.
import { h, clear, icon, topBar, nav, fmt } from './ui.js';
import { getPrint, imageUrl, displayName, deckCommanders } from './cards.js';
import { getDeck } from './store.js';
import { openCardDetail } from './pages.js';

const HAND_SIZE = 7;

function randomInt(n) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % n;
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = randomInt(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
function buildLibrary(deck) {
  const lib = [];
  for (const c of deck.cards) {
    const p = getPrint(c.id);
    if (p) for (let i = 0; i < c.q; i++) lib.push(p);
  }
  return lib;
}

function cardTile(p, onTap) {
  const img = p.generic
    ? h('div', { class: 'tile-img generic g-' + (p.O.ci || 'C') }, h('span', { class: 'generic-name' }, p.O.n))
    : h('div', { class: 'tile-img' },
        h('span', { class: 'tile-fallback' }, displayName(p)),
        imageUrl(p) ? h('img', { src: imageUrl(p), alt: displayName(p), draggable: false, onerror: e => e.target.remove() }) : null);
  return h('button', { class: 'pt-card', 'aria-label': 'Look at ' + displayName(p), onclick: onTap }, img);
}

export function openPlaytest(deckId) {
  const deck = getDeck(deckId);
  if (!deck) return;
  let hand = [], libraryLeft = 0, deals = 0;
  const info = h('p', { class: 'muted pt-info' });
  const handEl = h('div', { class: 'pt-hand' });
  const cmdEl = h('div', { class: 'pt-commanders' });

  const deal = () => {
    const d = getDeck(deckId);
    const lib = shuffle(buildLibrary(d));
    hand = lib.slice(0, HAND_SIZE);
    libraryLeft = lib.length - hand.length;
    deals++;
    render();
  };

  const render = () => {
    const d = getDeck(deckId);
    clear(handEl);
    if (!hand.length) {
      handEl.append(h('p', { class: 'muted' }, 'This deck has no cards yet. Add some cards, then come back to playtest.'));
    }
    hand.forEach((p, i) => handEl.append(cardTile(p, () => openCardDetail({ list: hand, index: i, deckId }))));
    const lands = hand.filter(p => p.O.isLand).length;
    info.textContent = hand.length
      ? `Opening hand #${deals} · ${lands} ${lands === 1 ? 'land' : 'lands'}, ${hand.length - lands} ${hand.length - lands === 1 ? 'spell' : 'spells'} · ${fmt(libraryLeft)} cards left in the library`
      : '';
    clear(cmdEl);
    const cmds = deckCommanders(d);
    if (cmds.length) {
      cmdEl.append(h('h3', { class: 'section-title' }, cmds.length > 1 ? 'Command zone' : 'Commander'),
        h('div', { class: 'pt-cmd-row' }, cmds.map((p, i) => cardTile(p, () => openCardDetail({ list: cmds, index: i, deckId })))));
    }
  };

  const reshuffle = h('button', { class: 'btn primary block pt-reshuffle', onclick: deal }, icon('shuffle'), ' Reshuffle and draw 7');
  const el = h('section', { class: 'playtest-page' },
    topBar({ back: () => nav.pop(), title: 'Playtest' }),
    h('div', { class: 'scroller pt-scroll' },
      h('h2', { class: 'pt-deck-name' }, deck.name),
      h('h3', { class: 'section-title' }, 'Opening hand'),
      info, handEl, cmdEl),
    h('div', { class: 'pt-bar' }, reshuffle));
  deal();
  nav.push({ el });
}
