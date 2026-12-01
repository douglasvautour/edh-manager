// The card browser: search bar, sort/filter, active-filter chips and a virtualised grid.
// Used for the card database, a deck's card list and the commander picker, so they all behave alike.
import { h, clear, icon, iconButton, topBar, segmented, fmt } from './ui.js';
import { D, runQuery, makeFilter, getPrint, imageUrl, costActive, setName, RARITIES, STATUSES, CMDR_OPTS, COLOR_MODES, KIND_OPTS, inDeck } from './cards.js';
import { EXTRA_KINDS } from './convert.js';
import { on, getStatus, nextStatus, setStatus, STATUS_LABEL, getDeck } from './store.js';
import { openCardDetail, openActionSheet, openSortPage, openFilterPage, openSettings } from './pages.js';

const LONG_PRESS_MS = 430;
const META_H = 30;
const GAP = 8;

export class CardBrowser {
  constructor(opts) {
    this.o = opts;
    this.st = { q: '', sort: { key: 'default', dir: 1 }, f: makeFilter(), scope: opts.deckId ? 'deck' : 'all', cardsOnly: !!(opts.deckId || opts.lock) };
    if (opts.presetFilter) Object.assign(this.st.f, opts.presetFilter);
    this.items = [];
    this.tiles = new Map();
    this.ver = 0;
    this.cols = 2; this.rowH = 300;
    this.build();
    this.dirty = true;
    this.unsub = on(d => {
      // Changing a card's status updates it in place; the list itself only re-filters on the next
      // search, filter or sort change (or "Refresh list"), so a card can be tapped on to Wishlist.
      if (d && d.kind === 'status' && !this.dirty) {
        this.statusChanged = true; this.ver++;
        this.updateRefreshHint();
        if (this.visible) this.render();
        return;
      }
      this.dirty = true; if (this.visible) this.refresh(true);
    });
  }

  // ---- page lifecycle (used by nav) ----
  get page() {
    return {
      el: this.el,
      onShow: () => { this.visible = true; if (this.dirty) this.refresh(true); else requestAnimationFrame(() => this.layout()); },
      onHide: () => { this.visible = false; },
      destroy: () => { this.unsub(); this.ro && this.ro.disconnect(); this.ro2 && this.ro2.disconnect(); },
    };
  }

  build() {
    const o = this.o;
    const right = [
      iconButton('sort', 'Sort', () => openSortPage(this)),
      iconButton('filter', 'Filter', () => openFilterPage(this), 'filter-btn'),
    ];
    if (o.extraRight) right.push(...o.extraRight);
    if (o.settings) right.push(iconButton('gear', 'Settings', () => openSettings()));
    this.filterBtn = right[1];

    this.input = h('input', {
      type: 'search', class: 'search-input', placeholder: 'Search name, type or text',
      autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: false, enterkeyhint: 'search',
    });
    let t = null;
    this.input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { this.st.q = this.input.value; this.refresh(); }, 140); });
    this.input.addEventListener('keydown', e => { if (e.key === 'Enter') this.input.blur(); });

    this.scopeEl = null;
    if (o.deckId) {
      this.scopeEl = segmented([['deck', 'In this deck'], ['all', 'All cards']], this.st.scope, v => { this.st.scope = v; this.refresh(); }, 'scope');
    }
    this.chipsEl = h('div', { class: 'active-chips' });
    this.countEl = h('div', { class: 'result-count' });
    this.refreshHint = h('button', { class: 'text-btn small refresh-hint', hidden: true, onclick: () => this.refresh(true) }, 'Refresh list');
    this.headerSlot = h('div', { class: 'browser-header' });
    this.grid = h('div', { class: 'grid' });
    this.scroller = h('div', { class: 'scroller' }, this.headerSlot,
      h('div', { class: 'list-bar' }, this.scopeEl, this.refreshHint, this.countEl), this.grid);
    this.el = h('section', { class: 'browser' + (o.cls ? ' ' + o.cls : '') },
      topBar({ back: o.back, title: o.title, titleEl: o.titleEl, right }),
      h('div', { class: 'search-row' }, h('label', { class: 'search-box' }, icon('search'), this.input)),
      this.chipsEl, this.scroller);

    this.scroller.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.ro = new ResizeObserver(() => { if (this.visible !== false) this.layout(); });
    this.ro.observe(this.scroller);
    this.ro2 = new ResizeObserver(() => this.schedule());
    this.ro2.observe(this.headerSlot);
    this.bindGestures();
  }

  setHeader(el) { clear(this.headerSlot); if (el) this.headerSlot.append(el); this.layout(); }

  source() {
    if (this.o.deckId && this.st.scope === 'deck') {
      const deck = getDeck(this.o.deckId);
      if (!deck) return [];
      this.qty = new Map(deck.cards.map(c => [c.id, c.q]));
      return deck.cards.map(c => getPrint(c.id)).filter(Boolean);
    }
    this.qty = null;
    return 'all';
  }

  updateRefreshHint() {
    this.refreshHint.hidden = !(this.statusChanged && this.st.f.status.length);
  }

  refresh(keepScroll = false) {
    this.dirty = false;
    this.statusChanged = false;
    this.updateRefreshHint();
    const top = this.scroller.scrollTop;
    this.items = runQuery(this.source(), this.st, this.o.lock);
    this.ver++;
    this.renderChips();
    const n = this.items.length;
    this.countEl.textContent = `${fmt(n)} ${n === 1 ? 'card' : 'cards'}`;
    if (this.o.onRefresh) this.o.onRefresh(this);
    this.layout();
    if (!keepScroll) this.scroller.scrollTop = 0; else this.scroller.scrollTop = top;
    this.render();
  }

  layout() {
    const w = this.grid.clientWidth;
    if (!w) return;
    const cols = w < 560 ? 2 : Math.max(3, Math.min(6, Math.floor((w + GAP) / (190 + GAP))));
    const tileW = (w - GAP * (cols - 1)) / cols;
    const imgH = Math.round(tileW * 680 / 488);
    const changed = cols !== this.cols || Math.abs(tileW - (this.tileW || 0)) > 0.5;
    this.cols = cols; this.tileW = tileW; this.imgH = imgH; this.rowH = imgH + META_H + GAP;
    const rows = Math.ceil(this.items.length / cols);
    this.grid.style.height = Math.max(0, rows * this.rowH - GAP) + 'px';
    if (changed) { this.ver++; }
    this.render();
  }

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = null; this.render(); });
  }

  render() {
    const top = this.scroller.scrollTop - this.grid.offsetTop;
    const vh = this.scroller.clientHeight || 800;
    const first = Math.max(0, Math.floor(top / this.rowH) - 3);
    const last = Math.ceil((top + vh) / this.rowH) + 3;
    const from = first * this.cols, to = Math.min(this.items.length, (last + 1) * this.cols);
    for (const [i, el] of this.tiles) if (i < from || i >= to) { el.remove(); this.tiles.delete(i); }
    for (let i = from; i < to; i++) {
      const p = this.items[i];
      const el = this.tiles.get(i);
      if (el && el._id === p.id && el._v === this.ver) continue;
      const tile = this.makeTile(p, i);
      if (el) el.replaceWith(tile); else this.grid.append(tile);
      this.tiles.set(i, tile);
    }
  }

  makeTile(p, i) {
    const col = i % this.cols, row = Math.floor(i / this.cols);
    const style = `left:${col * (this.tileW + GAP)}px;top:${row * this.rowH}px;width:${this.tileW}px`;
    const qty = this.qty ? this.qty.get(p.id) : 0;
    let markInDeck = false;
    if (this.o.deckId && this.st.scope === 'all') { const d = getDeck(this.o.deckId); markInDeck = d && inDeck(d, p); }
    let img;
    if (p.generic && !imageUrl(p)) {
      img = h('div', { class: 'tile-img generic g-' + (p.O.ci || 'C'), style: `height:${this.imgH}px` },
        h('span', { class: 'generic-name' }, p.O.n), h('span', { class: 'generic-sub' }, 'Basic land · any printing'));
    } else {
      const src = imageUrl(p);
      img = h('div', { class: 'tile-img', style: `height:${this.imgH}px` },
        h('span', { class: 'tile-fallback' }, p.pn || p.O.n),
        src ? h('img', { src, alt: p.pn || p.O.n, loading: 'lazy', decoding: 'async', draggable: false, onerror: e => e.target.remove() }) : null);
    }
    const s = p.generic ? null : getStatus(p.id);
    const tile = h('div', { class: 'tile', style, dataset: { i } },
      img,
      qty > 1 ? h('span', { class: 'qty-badge' }, '×' + qty) : null,
      markInDeck ? h('span', { class: 'indeck-badge' }, 'In deck') : null,
      p.O.xo ? h('span', { class: 'kind-badge' }, EXTRA_KINDS[p.O.xo]) : null,
      h('div', { class: 'tile-meta' },
        h('span', { class: 'setcn' }, p.generic ? 'Basic' : `${p.s.toUpperCase()} · ${p.cn}${p.l ? ' · ' + p.l.toUpperCase() : ''}`),
        s ? h('button', { class: 'st st-' + s, 'aria-label': 'Status: ' + STATUS_LABEL[s] + '. Tap to change.' }, STATUS_LABEL[s]) : null));
    tile._id = p.id; tile._v = this.ver;
    return tile;
  }

  bindGestures() {
    let timer = null, startX = 0, startY = 0, pressed = null, fired = false, lastFire = 0;
    const cancel = () => { clearTimeout(timer); timer = null; if (pressed) pressed.classList.remove('pressing'); pressed = null; };
    this.grid.addEventListener('pointerdown', e => {
      const tile = e.target.closest('.tile');
      if (!tile || e.button > 0) return;
      fired = false; startX = e.clientX; startY = e.clientY; pressed = tile;
      if (e.target.closest('.st')) return; // status button: no long press
      tile.classList.add('pressing');
      timer = setTimeout(() => {
        fired = true; lastFire = Date.now();
        tile.classList.remove('pressing');
        this.longPress(+tile.dataset.i);
      }, LONG_PRESS_MS);
    });
    this.grid.addEventListener('pointermove', e => {
      if (pressed && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) cancel();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => this.grid.addEventListener(ev, () => { clearTimeout(timer); if (pressed) pressed.classList.remove('pressing'); }));
    this.grid.addEventListener('click', e => {
      const tile = e.target.closest('.tile');
      if (!tile) return;
      if (fired || Date.now() - lastFire < 500) { fired = false; e.preventDefault(); return; }
      const i = +tile.dataset.i, p = this.items[i];
      if (!p) return;
      if (e.target.closest('.st')) {
        const ns = nextStatus(getStatus(p.id));
        setStatus(p.id, ns, p.pn || p.O.n);
        return;
      }
      this.tap(i);
    });
    this.grid.addEventListener('contextmenu', e => {
      const tile = e.target.closest('.tile');
      if (!tile) return;
      e.preventDefault();
      if (Date.now() - lastFire < 800) return;
      this.longPress(+tile.dataset.i);
    });
  }

  tap(i) {
    const p = this.items[i];
    if (this.o.onTap) { this.o.onTap(p, this, i); return; }
    if (p.generic && this.o.onGenericTap) { this.o.onGenericTap(p); return; }
    openCardDetail({ list: this.items, index: i, deckId: this.o.deckId });
  }
  longPress(i) {
    const p = this.items[i];
    if (!p) return;
    openActionSheet(p, { deckId: this.o.deckId, pick: this.o.onTap && this.o.pickLabel ? { label: this.o.pickLabel, fn: () => this.o.onTap(p, this, i) } : null, list: this.items, index: i });
  }

  // ---- active filter chips ----
  renderChips() {
    const f = this.st.f, chips = [];
    const add = (label, clearFn) => chips.push(h('button', { class: 'achip', onclick: () => { clearFn(); this.refresh(); } }, label, icon('close')));
    if (this.o.lock) chips.push(h('span', { class: 'achip locked', title: 'This filter is part of this list' }, icon('lock'), this.o.lock.label));
    if (f.name) add(`Name: ${f.name}`, () => f.name = '');
    if (f.text) add(`Text: ${f.text}`, () => f.text = '');
    if (f.types.length) add(`Type: ${f.types.join(f.typeMode === 'all' ? ' + ' : ' or ')}`, () => f.types = []);
    if (f.legendary) add('Legendary', () => f.legendary = false);
    if (f.sub) add(`Creature type: ${f.sub}`, () => f.sub = '');
    if (f.sets.length) add(f.sets.length === 1 ? `Set: ${setName(f.sets[0])}` : `${f.sets.length} sets`, () => f.sets = []);
    if (f.colors.length) {
      const mode = COLOR_MODES.find(m => m[0] === f.colorMode)[1];
      add(`${f.colorBasis === 'identity' ? 'Identity' : 'Colour'} ${mode.toLowerCase()} ${f.colors.join('')}`, () => f.colors = []);
    }
    if (f.produced.length) add(`Makes ${f.produced.join('')}`, () => f.produced = []);
    if (f.cmdr !== 'any') add(CMDR_OPTS.find(c => c[0] === f.cmdr)[1], () => f.cmdr = 'any');
    if (costActive(f.cost)) {
      const c = f.cost; const s = (c.g ? `{${c.g}}` : '') + 'XWUBRGC'.split('').map(k => `{${k}}`.repeat(c[k] || 0)).join('');
      add(`Cost ${f.costMode === 'exact' ? '=' : '≥'} ${s.replace(/[{}]/g, '')}`, () => { for (const k in f.cost) f.cost[k] = 0; });
    }
    if (f.mvMin !== '' || f.mvMax !== '') add(`MV ${f.mvMin === '' ? '0' : f.mvMin}–${f.mvMax === '' ? '∞' : f.mvMax}`, () => { f.mvMin = ''; f.mvMax = ''; });
    if (f.rarity.length) add(f.rarity.map(r => RARITIES.find(x => x[0] === r)[1]).join(', '), () => f.rarity = []);
    if (f.kind !== 'all' && !this.st.cardsOnly) add(KIND_OPTS.find(k => k[0] === f.kind)[1], () => f.kind = 'all');
    if (f.status.length) add(f.status.map(s => STATUSES.find(x => x[0] === s)[1]).join(', '), () => f.status = []);
    const sortLabel = this.st.sort.key !== 'default' || this.st.sort.dir < 0;
    clear(this.chipsEl);
    this.chipsEl.append(...chips);
    this.chipsEl.hidden = !chips.length;
    this.filterBtn.classList.toggle('active', chips.length > (this.o.lock ? 1 : 0));
    this.el.querySelector('[aria-label="Sort"]').classList.toggle('active', sortLabel);
  }
}
