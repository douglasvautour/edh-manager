// Card detail page, the long-press action sheet, and the sort / filter pages.
import { h, clear, icon, iconButton, topBar, segmented, chip, openSheet, toast, nav, renderSymbols, renderRules, pips, symbolImg, fmt } from './ui.js';
import {
  D, imageUrl, gathererUrl, scryfallUrl, displayName, setName, runQuery, makeFilter, TYPES, RARITIES, STATUSES,
  COLOR_MODES, CMDR_OPTS, KIND_OPTS, eligibility, getPrint, printsOf, addFetchedCard, maxCopies, copiesInDeck, deckEntry, deckIdentity, maskToStr,
} from './cards.js';
import { state as user, on, getStatus, setStatus, STATUS_LABEL, getDeck } from './store.js';
import { addToDeck, removeFromDeck, setQty, removeCommander } from './decks.js';
import { LANG_NAMES } from './io.js';
import { EXTRA_KINDS } from './convert.js';
import { cardCombosSection, edhrecCardUrl } from './combos.js';
export { openSettings } from './settings.js';

const RARITY_NAME = Object.fromEntries(RARITIES);
const LEGAL_NAME = { legal: 'Legal', banned: 'Banned', not_legal: 'Not legal', restricted: 'Restricted' };

// ================= Card detail =================
export function openCardDetail({ list, index, deckId }) {
  let i = index;
  let override = null; // another printing chosen from "Other printings"
  let back = false;
  let comboEl = null, comboFor = null;
  const pos = h('span', { class: 'detail-pos' });
  const content = h('div', { class: 'detail-content' });
  const scroller = h('div', { class: 'scroller detail-scroll' }, content);
  const el = h('section', { class: 'detail-page' },
    topBar({ back: () => nav.pop(), titleEl: h('div', { class: 'topbar-title small' }, pos) }), scroller);

  const current = () => override || list[i];
  const go = d => {
    if (i + d < 0 || i + d >= list.length) return;
    i += d; override = null; back = false; render(); scroller.scrollTop = 0;
  };

  function render() {
    const p = current();
    if (!p) return;
    const o = p.O;
    pos.textContent = list.length > 1 && !override ? `${i + 1} of ${fmt(list.length)}` : displayName(p);
    clear(content);

    // Image with swipe left/right to move through the list
    const imgBox = h('div', { class: 'detail-img' });
    if (p.generic) imgBox.append(h('div', { class: 'tile-img generic big g-' + (o.ci || 'C') }, h('span', { class: 'generic-name' }, o.n), h('span', { class: 'generic-sub' }, 'Basic land · any printing')));
    else {
      imgBox.append(h('span', { class: 'tile-fallback' }, displayName(p)));
      const src = imageUrl(p, 'large', back);
      if (src) imgBox.append(h('img', { src, alt: displayName(p), draggable: false, onerror: e => e.target.remove() }));
      if (p.b) imgBox.append(h('button', { class: 'flip-btn', 'aria-label': 'Show other side', onclick: () => { back = !back; render(); } }, icon('flip'), 'Flip'));
    }
    bindSwipe(imgBox, go);
    const nav2 = list.length > 1 && !override ? h('div', { class: 'pager' },
      h('button', { class: 'btn small', disabled: i === 0, onclick: () => go(-1) }, '‹ Previous'),
      h('span', { class: 'muted' }, 'Swipe the card to browse'),
      h('button', { class: 'btn small', disabled: i >= list.length - 1, onclick: () => go(1) }, 'Next ›')) : null;
    content.append(imgBox, nav2);

    // Status and actions
    if (!p.generic) {
      content.append(h('div', { class: 'detail-status' },
        segmented([['c', 'Collection'], ['w', 'Wishlist'], ['n', 'None']], getStatus(p.id), v => setStatus(p.id, v, displayName(p)), 'status-seg')));
    }
    content.append(h('div', { class: 'detail-actions' },
      o.xo ? null : h('button', { class: 'btn primary', onclick: () => openActionSheet(p, { deckId, list, index: i, fromDetail: true }) }, 'Add to deck…'),
      !p.generic ? h('a', { class: 'btn', href: gathererUrl(p), target: '_blank', rel: 'noopener' }, 'Gatherer ', icon('external')) : null,
      !p.generic ? h('a', { class: 'btn', href: scryfallUrl(p), target: '_blank', rel: 'noopener' }, 'Scryfall ', icon('external')) : null,
      !p.generic && !o.xo ? h('a', { class: 'btn', href: edhrecCardUrl(o), target: '_blank', rel: 'noopener' }, 'EDHREC ', icon('external')) : null));

    // Oracle text
    const faces = o.fs || [o];
    const info = h('div', { class: 'card-info' });
    faces.forEach((f, fi) => {
      info.append(h('div', { class: 'face' },
        h('div', { class: 'face-head' }, h('h2', null, fi === 0 && p.pn && !o.fs ? p.pn : f.n), h('span', { class: 'cost' }, renderSymbols(f.mc))),
        p.pn && fi === 0 && !o.fs ? h('div', { class: 'muted' }, o.n) : null,
        h('div', { class: 'type-line' }, f.t),
        renderRules(f.x),
        f.pt ? h('div', { class: 'pt' }, f.pt) : null,
        f.ly ? h('div', { class: 'pt' }, 'Loyalty ' + f.ly) : null,
        f.df ? h('div', { class: 'pt' }, 'Defense ' + f.df) : null));
    });
    if (p.f) info.append(h('p', { class: 'flavor' }, p.f));
    content.append(info);

    // Details table
    const rows = [];
    const row = (k, v) => rows.push(h('tr', null, h('th', null, k), h('td', null, v)));
    if (!p.generic) {
      row('Set', `${setName(p.s)} (${p.s.toUpperCase()})`);
      row('Collector number', p.cn);
      row('Rarity', RARITY_NAME[p.r] || p.r);
      if (p.a) row('Artist', p.a);
      if (p.d) row('Released', p.d);
      row('Language', LANG_NAMES[p.l || 'en'] || p.l);
    }
    if (o.xo) row('Kind', `${EXTRA_KINDS[o.xo]} · collection only`);
    else {
      row('Mana value', String(o.mv));
      row('Colour identity', pips(o.ci));
      row('Commander format', LEGAL_NAME[o.lg] || o.lg);
      row('Can be your commander', o.cmd ? 'Yes' : 'No');
    }
    content.append(h('table', { class: 'info-table' }, h('tbody', null, rows)));

    // Combos (Commander Spellbook) — kept while the same card is shown, refreshed for status changes
    if (comboFor !== o.id) { comboEl = cardCombosSection(p); comboFor = o.id; }
    else if (comboEl && comboEl.rerender) comboEl.rerender();
    if (comboEl) content.append(comboEl);

    // Other printings
    if (!p.generic) {
      const others = printsOf(p.o).filter(x => x.id !== p.id).sort((a, b) => (a.d || '') < (b.d || '') ? 1 : -1);
      if (others.length) {
        const strip = h('div', { class: 'printings' });
        for (const x of others.slice(0, 200)) {
          const s = getStatus(x.id);
          strip.append(h('button', { class: 'printing', onclick: () => { override = x; back = false; render(); scroller.scrollTop = 0; } },
            h('div', { class: 'printing-img' }, h('span', { class: 'tile-fallback' }, x.s.toUpperCase()), imageUrl(x, 'small') ? h('img', { src: imageUrl(x, 'small'), loading: 'lazy', alt: '', onerror: e => e.target.remove() }) : null),
            h('span', { class: 'printing-label' }, `${x.s.toUpperCase()} · ${x.cn}${x.l ? ' · ' + x.l.toUpperCase() : ''}`),
            h('span', { class: 'dot st-' + s, title: STATUS_LABEL[s] })));
        }
        content.append(h('h3', { class: 'section-title' }, `Other printings (${others.length})`), strip);
      }
      content.append(h('div', { class: 'detail-actions' }, h('button', { class: 'btn', onclick: () => openLanguages(p, x => { override = x; render(); }) }, 'Other languages…')));
    }
  }

  const keys = e => { if (nav.top() !== page) return; if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  const unsub = on(() => render());
  document.addEventListener('keydown', keys);
  const page = { el, destroy: () => { unsub(); document.removeEventListener('keydown', keys); } };
  render();
  nav.push(page);
}

function bindSwipe(el, go) {
  let x0 = 0, y0 = 0, active = false;
  el.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; active = true; }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (!active) return;
    const t = e.touches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) > Math.abs(dy) * 1.3) el.style.transform = `translateX(${dx * 0.35}px)`;
  }, { passive: true });
  el.addEventListener('touchend', e => {
    if (!active) return; active = false;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    el.style.transform = '';
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
}

async function openLanguages(p, onPick) {
  openSheet(async (body, s) => {
    body.append(h('h2', { class: 'sheet-title' }, 'Other languages'), h('p', { class: 'muted' }, 'Looking up this printing in other languages on Scryfall…'));
    let list = [];
    try {
      const q = `set:${p.s} number:"${p.cn}" lang:any`;
      const r = await fetch('https://api.scryfall.com/cards/search?unique=prints&include_multilingual=true&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
      if (r.ok) list = (await r.json()).data || [];
    } catch (e) { /* offline */ }
    clear(body);
    body.append(h('h2', { class: 'sheet-title' }, 'Other languages'));
    const others = list.filter(c => c.lang !== (p.l || 'en'));
    if (!others.length) { body.append(h('p', { class: 'muted' }, list.length ? 'This printing only exists in this language.' : 'Could not reach Scryfall. Check your connection and try again.')); return; }
    body.append(h('p', { class: 'muted' }, 'Choose one to add it to your card list. You can then mark it as Collection or Wishlist.'));
    for (const c of others) {
      body.append(h('button', { class: 'list-row', onclick: () => { const x = addFetchedCard(c); s.close(); if (x) { onPick(x); toast(`Added the ${LANG_NAMES[c.lang] || c.lang} printing`, false); } } },
        h('span', { class: 'grow' }, LANG_NAMES[c.lang] || c.lang, h('span', { class: 'muted' }, '  ' + (c.printed_name || c.name))),
        D.byId.has(c.id) ? h('span', { class: 'muted' }, 'Added') : icon('chevron')));
    }
  });
}

// ================= Long-press action sheet =================
export function openActionSheet(p, ctx = {}) {
  let unsub = null;
  openSheet((body, sheet) => {
    const render = () => {
      clear(body);
      const o = p.O;
      body.append(h('div', { class: 'as-head' },
        p.generic ? h('div', { class: 'as-thumb generic g-' + (o.ci || 'C') }) : h('div', { class: 'as-thumb' }, imageUrl(p, 'small') ? h('img', { src: imageUrl(p, 'small'), alt: '', onerror: e => e.target.remove() }) : null),
        h('div', { class: 'grow' },
          h('div', { class: 'as-name' }, displayName(p), ' ', h('span', { class: 'cost' }, renderSymbols(o.mc))),
          h('div', { class: 'muted' }, p.generic ? 'Basic land · any printing' : `${setName(p.s)} · ${p.s.toUpperCase()} ${p.cn}`))));
      if (ctx.pick) body.append(h('button', { class: 'btn primary block', onclick: () => { sheet.close(); ctx.pick.fn(); } }, ctx.pick.label));
      if (!p.generic) body.append(segmented([['c', 'Collection'], ['w', 'Wishlist'], ['n', 'None']], getStatus(p.id), v => setStatus(p.id, v, displayName(p)), 'status-seg'));
      if (!ctx.fromDetail) body.append(h('button', { class: 'btn block', onclick: () => { sheet.close(); openCardDetail({ list: ctx.list || [p], index: ctx.list ? ctx.index : 0, deckId: ctx.deckId }); } }, 'View details'));

      if (o.xo) {
        body.append(h('p', { class: 'muted' }, `${EXTRA_KINDS[o.xo]}s are tracked for your collection and set completion, but can’t go in a deck.`));
        return;
      }
      // Current deck (when opened from inside a deck)
      const cur = ctx.deckId ? getDeck(ctx.deckId) : null;
      if (cur) {
        body.append(h('h3', { class: 'section-title' }, 'This deck'));
        const cmdSlot = cur.cmd.indexOf(p.id);
        if (cmdSlot >= 0) {
          body.append(h('div', { class: 'list-row static' }, h('span', { class: 'grow' }, 'This is the deck’s commander'),
            h('button', { class: 'btn small danger-text', onclick: () => removeCommander(cur.id, cmdSlot) }, 'Remove as commander')));
        } else body.append(deckRow(cur, p, true));
      }

      // Other decks
      const decks = user.decks.filter(d => !cur || d.id !== cur.id);
      body.append(h('h3', { class: 'section-title' }, cur ? 'Other decks' : 'Decks'));
      if (!decks.length) { body.append(h('p', { class: 'muted' }, user.decks.length ? 'No other decks.' : 'You have no decks yet. Create one in the Decks tab.')); return; }
      const rows = [], hidden = [];
      for (const d of decks) {
        const el = eligibility(d, p);
        const has = copiesInDeck(d, p.O.id) > 0;
        if (el.ok || has) rows.push(deckRow(d, p, false));
        else hidden.push([d, el.why]);
      }
      if (!rows.length) body.append(h('p', { class: 'muted' }, 'This card isn’t eligible for any of your decks.'));
      body.append(...rows);
      if (hidden.length) {
        const det = h('details', { class: 'ineligible' }, h('summary', null, `Not eligible for ${hidden.length} ${hidden.length === 1 ? 'deck' : 'decks'}`));
        for (const [d, why] of hidden) det.append(h('div', { class: 'list-row static' }, h('span', { class: 'grow' }, d.name), h('span', { class: 'muted' }, why)));
        body.append(det);
      }
    };
    render();
    unsub = on(render);
  }, { onClose: () => unsub && unsub() });
}

function deckRow(d, p, isCurrent) {
  const el = eligibility(d, p);
  const entry = deckEntry(d, p.id);
  const has = copiesInDeck(d, p.O.id) > 0;
  const multi = maxCopies(p.O) > 1;
  const name = h('span', { class: 'grow' }, isCurrent ? '' : d.name, isCurrent ? '' : ' ', pips(maskToStr(deckIdentity(d)), 'small'));
  if (isCurrent) name.prepend(entry || has ? 'In this deck' : 'Not in this deck');
  if (multi && (entry || el.ok)) {
    const q = entry ? entry.q : 0;
    return h('div', { class: 'list-row static' }, name,
      h('div', { class: 'stepper' },
        h('button', { class: 'icon-btn', 'aria-label': 'One fewer', disabled: q === 0, onclick: () => setQty(d.id, p.id, q - 1) }, icon('minus')),
        h('span', { class: 'qty' }, String(q)),
        h('button', { class: 'icon-btn', 'aria-label': 'One more', disabled: !el.ok && !entry, onclick: () => entry ? setQty(d.id, p.id, q + 1) : addToDeck(d.id, p.id) }, icon('plus'))));
  }
  if (has) return h('div', { class: 'list-row static' }, name, h('span', { class: 'ok-text' }, icon('check'), ' In deck'),
    h('button', { class: 'btn small danger-text', onclick: () => removeFromDeck(d.id, p.id) }, 'Remove'));
  if (el.ok) return h('div', { class: 'list-row static' }, name, h('button', { class: 'btn small primary', onclick: () => addToDeck(d.id, p.id) }, isCurrent ? 'Add to this deck' : 'Add'));
  return h('div', { class: 'list-row static' }, name, h('span', { class: 'muted' }, el.why));
}

// ================= Sort page =================
export function openSortPage(browser) {
  const st = browser.st;
  const list = h('div', { class: 'option-list' });
  const render = () => {
    clear(list);
    for (const [key, label] of [['default', 'Set code & collector number'], ['name', 'Card name'], ['color', 'Colour (W, U, B, R, G, multicolour, colourless, lands)'], ['release', 'Set & collector number, oldest set first']]) {
      list.append(h('button', { class: 'list-row' + (st.sort.key === key ? ' selected' : ''), onclick: () => { st.sort.key = key; browser.dirty = true; render(); } },
        h('span', { class: 'grow' }, label), st.sort.key === key ? icon('check') : null));
    }
  };
  render();
  const el = h('section', { class: 'form-page' },
    topBar({ back: () => nav.pop(), title: 'Sort' }),
    h('div', { class: 'scroller form' },
      h('h3', { class: 'section-title' }, 'Sort by'), list,
      h('h3', { class: 'section-title' }, 'Direction'),
      segmented([[1, 'Ascending'], [-1, 'Descending']], st.sort.dir, v => { st.sort.dir = v; browser.dirty = true; }),
      h('button', { class: 'btn primary block', onclick: () => nav.pop() }, 'Done')));
  nav.push({ el });
}

// ================= Filter page =================
export function openFilterPage(browser) {
  const f = browser.st.f;
  const countBtn = h('button', { class: 'btn primary block sticky-bottom', onclick: () => nav.pop() }, 'Show cards');
  let t = null;
  const changed = () => {
    browser.dirty = true;
    clearTimeout(t);
    t = setTimeout(() => {
      const n = runQuery(browser.source(), browser.st, browser.o.lock).length;
      countBtn.textContent = `Show ${fmt(n)} ${n === 1 ? 'card' : 'cards'}`;
    }, 120);
  };
  const form = h('div', { class: 'scroller form' });

  const textField = (label, key, placeholder, list) => h('label', { class: 'field' }, h('span', null, label),
    h('input', { type: 'text', value: f[key], placeholder, list, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: false, oninput: e => { f[key] = e.target.value; changed(); } }));

  const chipGroup = (options, arr) => {
    const wrap = h('div', { class: 'chips' });
    const render = () => {
      clear(wrap);
      for (const [val, label] of options) wrap.append(chip(label, arr.includes(val), () => {
        const i = arr.indexOf(val); if (i >= 0) arr.splice(i, 1); else arr.push(val); render(); changed();
      }));
    };
    render();
    return wrap;
  };
  const symbolGroup = (arr, syms) => {
    const wrap = h('div', { class: 'chips symbols' });
    const render = () => {
      clear(wrap);
      for (const s of syms) wrap.append(h('button', { class: 'chip sym' + (arr.includes(s) ? ' on' : ''), 'aria-pressed': String(arr.includes(s)), 'aria-label': s, onclick: () => {
        const i = arr.indexOf(s); if (i >= 0) arr.splice(i, 1); else arr.push(s); render(); changed();
      } }, symbolImg(`{${s}}`)));
    };
    render();
    return wrap;
  };

  // Mana cost builder
  const costDisplay = h('div', { class: 'cost-display' });
  const renderCost = () => {
    clear(costDisplay);
    const c = f.cost;
    const syms = (c.g ? [`{${c.g}}`] : []).concat(...['X', 'W', 'U', 'B', 'R', 'G', 'C'].map(k => new Array(c[k]).fill(`{${k}}`)));
    if (!syms.length) costDisplay.append(h('span', { class: 'muted' }, 'Tap symbols to build a cost'));
    else syms.forEach(s => costDisplay.append(symbolImg(s)));
  };
  const costPad = h('div', { class: 'chips symbols' },
    ...['W', 'U', 'B', 'R', 'G', 'C', 'X'].map(k => h('button', { class: 'chip sym', 'aria-label': 'Add ' + k, onclick: () => { f.cost[k]++; renderCost(); changed(); } }, symbolImg(`{${k}}`))),
    h('button', { class: 'chip', onclick: () => { f.cost.g++; renderCost(); changed(); } }, '+1 generic'),
    h('button', { class: 'chip', onclick: () => { for (const k in f.cost) f.cost[k] = 0; renderCost(); changed(); } }, 'Clear'));
  renderCost();

  // Sets
  const setsBtn = h('button', { class: 'list-row' });
  const renderSetsBtn = () => { clear(setsBtn); setsBtn.append(h('span', { class: 'grow' }, f.sets.length ? f.sets.map(s => s.toUpperCase()).join(', ') : 'All sets'), icon('chevron')); };
  setsBtn.onclick = () => openSetPicker(f.sets, () => { renderSetsBtn(); changed(); });
  renderSetsBtn();

  const datalist = h('datalist', { id: 'subtypes-list' }, D.subtypes.map(s => h('option', { value: s })));

  const build = () => {
    clear(form);
    form.append(
      browser.st.cardsOnly ? null : h('h3', { class: 'section-title' }, 'Show'),
      browser.st.cardsOnly ? null : segmented(KIND_OPTS, f.kind, v => { f.kind = v; changed(); }, 'small wrap'),
      textField('Card name', 'name', 'Part of a name'),
      textField('Oracle text', 'text', 'e.g. draw a card'),
      h('h3', { class: 'section-title' }, 'Card type'),
      chipGroup(TYPES.map(t => [t, t]), f.types),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Match'), segmented([['any', 'Any selected'], ['all', 'All selected']], f.typeMode, v => { f.typeMode = v; changed(); }, 'small')),
      h('h3', { class: 'section-title' }, 'Creature type'),
      textField('Creature type', 'sub', 'e.g. Elf, Dragon', 'subtypes-list'), datalist,
      h('div', { class: 'chips' }, chip('Legendary only', f.legendary, e => { f.legendary = !f.legendary; e.currentTarget.classList.toggle('on', f.legendary); changed(); })),
      h('h3', { class: 'section-title' }, 'Sets'), setsBtn,
      h('h3', { class: 'section-title' }, 'Colours'),
      symbolGroup(f.colors, ['W', 'U', 'B', 'R', 'G', 'C']),
      segmented(COLOR_MODES, f.colorMode, v => { f.colorMode = v; changed(); }, 'small'),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Using'), segmented([['color', 'Card colour'], ['identity', 'Colour identity']], f.colorBasis, v => { f.colorBasis = v; changed(); }, 'small')),
      h('h3', { class: 'section-title' }, 'Mana produced'),
      symbolGroup(f.produced, ['W', 'U', 'B', 'R', 'G', 'C']),
      h('h3', { class: 'section-title' }, 'Commander'),
      segmented(CMDR_OPTS, f.cmdr, v => { f.cmdr = v; changed(); }, 'small wrap'),
      h('h3', { class: 'section-title' }, 'Mana cost'),
      costDisplay, costPad,
      segmented([['atleast', 'Contains at least'], ['exact', 'Exactly']], f.costMode, v => { f.costMode = v; changed(); }, 'small'),
      h('div', { class: 'row mv' },
        h('label', { class: 'field inline' }, h('span', null, 'Mana value from'), h('input', { type: 'number', inputmode: 'numeric', min: 0, value: f.mvMin, oninput: e => { f.mvMin = e.target.value; changed(); } })),
        h('label', { class: 'field inline' }, h('span', null, 'to'), h('input', { type: 'number', inputmode: 'numeric', min: 0, value: f.mvMax, oninput: e => { f.mvMax = e.target.value; changed(); } }))),
      h('h3', { class: 'section-title' }, 'Rarity'),
      chipGroup(RARITIES, f.rarity),
      h('h3', { class: 'section-title' }, 'Collection status'),
      chipGroup(STATUSES, f.status),
      countBtn);
  };
  build();
  const reset = h('button', { class: 'text-btn', onclick: () => { Object.assign(f, makeFilter()); renderCost(); renderSetsBtn(); build(); changed(); } }, 'Reset');
  const el = h('section', { class: 'form-page' }, topBar({ back: () => nav.pop(), title: 'Filter', right: [reset] }), form);
  changed();
  nav.push({ el });
}

function openSetPicker(selected, onDone) {
  const sets = [...D.sets.values()].filter(s => D.setTotals.get(s.code) || selected.includes(s.code)).sort((a, b) => (a.d < b.d ? 1 : -1));
  const owned = new Map();
  for (const [id, s] of user.collection) if (s === 'c') { const p = getPrint(id); if (p) owned.set(p.s, (owned.get(p.s) || 0) + 1); }
  const list = h('div', { class: 'option-list' });
  let q = '';
  const render = () => {
    clear(list);
    const ql = q.toLowerCase();
    for (const s of sets) {
      if (ql && !s.n.toLowerCase().includes(ql) && !s.code.includes(ql)) continue;
      const on = selected.includes(s.code);
      list.append(h('button', { class: 'list-row' + (on ? ' selected' : ''), onclick: () => {
        const i = selected.indexOf(s.code); if (i >= 0) selected.splice(i, 1); else selected.push(s.code); render(); onDone();
      } },
        h('span', { class: 'check' }, on ? icon('check') : null),
        h('span', { class: 'grow' }, s.n, h('span', { class: 'muted' }, ` ${s.code.toUpperCase()} · ${(s.d || '').slice(0, 4)}`)),
        h('span', { class: 'muted' }, `${owned.get(s.code) || 0}/${D.setTotals.get(s.code) || 0}`)));
    }
  };
  render();
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Search sets', oninput: e => { q = e.target.value; render(); } });
  const clearBtn = h('button', { class: 'text-btn', onclick: () => { selected.length = 0; render(); onDone(); } }, 'Clear');
  const el = h('section', { class: 'form-page' }, topBar({ back: () => nav.pop(), title: 'Sets', right: [clearBtn] }),
    h('div', { class: 'search-row' }, h('label', { class: 'search-box' }, icon('search'), search)),
    h('div', { class: 'scroller form' }, list));
  nav.push({ el });
}
