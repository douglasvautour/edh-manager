// DOM helpers, icons, sheets, toasts, navigation stacks, mana symbols.
import { undo } from './store.js';

// Let append/prepend skip empty values (null/undefined/false) instead of writing "null" into the page.
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const name of ['append', 'prepend']) {
    const native = proto[name];
    proto[name] = function (...nodes) { return native.apply(this, nodes.filter(n => n != null && n !== false)); };
  }
}

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

// ---- Icons (24px, stroke) ----
function gearPath() {
  const pts = [], teeth = 8, ro = 10, ri = 7.6;
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2 - Math.PI / 2;
    const r = (i % 4 < 2) ? ro : ri;
    pts.push([12 + r * Math.cos(a), 12 + r * Math.sin(a)]);
  }
  return 'M' + pts.map(p => p.map(n => n.toFixed(2)).join(' ')).join('L') + 'Z';
}
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  sort: '<path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M17 20V4M13.5 7.5L17 4l3.5 3.5"/>',
  filter: '<path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/>',
  gear: `<path d="${gearPath()}"/><circle cx="12" cy="12" r="3"/>`,
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  cards: '<rect x="3" y="6" width="11" height="15" rx="1.5"/><path d="M8 3h11.5A1.5 1.5 0 0 1 21 4.5V18"/>',
  decks: '<rect x="4" y="9" width="16" height="12" rx="1.5"/><path d="M6 6h12M8 3h8"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  flip: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 4v4h-4M20 15a8 8 0 0 1-14 3l-2-2M4 20v-4h4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  game: '<path d="M12 20.5s-7.5-4.6-7.5-10.3A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.6c0 5.7-7.5 10.3-7.5 10.3z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  minus: '<path d="M5 12h14"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
  playtest: '<rect x="2.5" y="7" width="9" height="13" rx="1.5" transform="rotate(-12 7 13.5)"/><rect x="8" y="4" width="9" height="13" rx="1.5"/><path d="M11.5 8.5v5l4-2.5z" fill="currentColor" stroke="none"/>',
  shuffle: '<path d="M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 3.8C14.3 15 15.5 16 17.5 16H21M18 13l3 3-3 3M3 16h3.5c1.3 0 2.2-.4 3-1.1M13.5 8.1c.8-.7 1.7-1.1 3-1.1H21M18 4l3 3-3 3"/>',
};
export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = 'icon ' + cls;
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span;
}
export function iconButton(name, label, onclick, cls = '') {
  return h('button', { class: 'icon-btn ' + cls, 'aria-label': label, title: label, onclick }, icon(name));
}

// ---- Mana symbols (Scryfall's symbol images) ----
export function symbolImg(sym) {
  const code = sym.replace(/[{}]/g, '').replace(/\//g, '');
  const img = h('img', { class: 'ms', alt: sym, src: `https://svgs.scryfall.io/card-symbols/${encodeURIComponent(code)}.svg`, draggable: false });
  img.onerror = () => { img.replaceWith(h('span', { class: 'ms-text' }, sym)); };
  return img;
}
export function renderSymbols(text) {
  const frag = document.createDocumentFragment();
  const re = /\{[^}]+\}/g; let last = 0, m;
  while ((m = re.exec(text || ''))) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    frag.append(symbolImg(m[0]));
    last = m.index + m[0].length;
  }
  if (last < (text || '').length) frag.append(text.slice(last));
  return frag;
}
export function renderRules(text) {
  const div = h('div', { class: 'rules' });
  for (const para of (text || '').split('\n')) if (para.trim()) div.append(h('p', null, renderSymbols(para)));
  return div;
}
// Simple coloured pips (always available offline)
const PIP_NAME = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colourless' };
export function pips(colors, cls = '') {
  const s = h('span', { class: 'pips ' + cls });
  const list = colors ? colors.split('') : ['C'];
  for (const c of list) s.append(h('span', { class: 'pip pip-' + c, title: PIP_NAME[c], 'aria-label': PIP_NAME[c] }, c));
  return s;
}

// ---- Segmented control ----
export function segmented(options, value, onchange, cls = '') {
  const wrap = h('div', { class: 'seg ' + cls, role: 'tablist' });
  const render = v => {
    clear(wrap);
    for (const [val, label] of options) {
      wrap.append(h('button', {
        class: 'seg-btn' + (val === v ? ' on' : ''), role: 'tab', 'aria-selected': String(val === v),
        onclick: () => { render(val); onchange(val); },
      }, label));
    }
  };
  render(value);
  wrap.set = render;
  return wrap;
}

export function chip(label, on, onclick, cls = '') {
  return h('button', { class: 'chip' + (on ? ' on' : '') + ' ' + cls, 'aria-pressed': String(!!on), onclick }, label);
}

// ---- Bottom sheets ----
const sheetStack = [];
// Track whether a finger (or mouse button) is currently down, so a sheet opened by a long press
// ignores that same touch until it's lifted (otherwise iOS starts selecting text in the sheet).
let pointersDown = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointersDown++; }, true);
  const up = () => { pointersDown = Math.max(0, pointersDown - 1); };
  ['pointerup', 'pointercancel'].forEach(ev => window.addEventListener(ev, up, true));
  window.addEventListener('touchend', e => { if (!e.touches.length) pointersDown = 0; }, true);
  window.addEventListener('blur', () => { pointersDown = 0; });
}
export function openSheet(build, opts = {}) {
  const backdrop = h('div', { class: 'sheet-backdrop' });
  if (pointersDown > 0) {
    backdrop.classList.add('awaiting-release');
    const release = () => {
      setTimeout(() => backdrop.classList.remove('awaiting-release'), 60);
      ['pointerup', 'pointercancel', 'touchend', 'touchcancel'].forEach(ev => window.removeEventListener(ev, release, true));
      clearTimeout(fallback);
    };
    const fallback = setTimeout(release, 4000);
    ['pointerup', 'pointercancel', 'touchend', 'touchcancel'].forEach(ev => window.addEventListener(ev, release, true));
  }
  const panel = h('div', { class: 'sheet' + (opts.tall ? ' tall' : ''), role: 'dialog', 'aria-modal': 'true' });
  const api = {
    close() {
      if (api.closed) return; api.closed = true;
      panel.classList.add('closing'); backdrop.classList.add('closing');
      setTimeout(() => { backdrop.remove(); }, 180);
      const i = sheetStack.indexOf(api); if (i >= 0) sheetStack.splice(i, 1);
      opts.onClose && opts.onClose();
    },
    panel,
  };
  backdrop.addEventListener('click', e => { if (e.target === backdrop) api.close(); });
  panel.append(h('div', { class: 'sheet-grip' }));
  const body = h('div', { class: 'sheet-body' });
  panel.append(body);
  backdrop.append(panel);
  document.body.append(backdrop);
  sheetStack.push(api);
  build(body, api);
  return api;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheetStack.length) sheetStack[sheetStack.length - 1].close(); });

export function confirmSheet(message, okLabel = 'OK', danger = false) {
  return new Promise(resolve => {
    let answered = false;
    openSheet((body, s) => {
      body.append(h('p', { class: 'sheet-msg' }, message),
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', onclick: () => { answered = true; s.close(); resolve(false); } }, 'Cancel'),
          h('button', { class: 'btn primary' + (danger ? ' danger' : ''), onclick: () => { answered = true; s.close(); resolve(true); } }, okLabel)));
    }, { onClose: () => { if (!answered) resolve(false); } });
  });
}

// ---- Toast with Undo ----
let toastEl = null, toastTimer = null;
export function toast(message, withUndo = true) {
  if (!toastEl) { toastEl = h('div', { class: 'toast', role: 'status' }); document.body.append(toastEl); }
  clear(toastEl);
  toastEl.append(h('span', { class: 'toast-msg' }, message));
  if (withUndo) toastEl.append(h('button', { class: 'toast-btn', onclick: () => { const l = undo(); hideToast(); if (l) toast('Undid: ' + l, false); } }, 'Undo'));
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 3500);
}
function hideToast() { if (toastEl) toastEl.classList.remove('show'); }

// ---- Navigation: one page stack per tab ----
export const nav = {
  tabs: {}, current: null,
  init(tabEls) { for (const [k, el] of Object.entries(tabEls)) this.tabs[k] = { el, stack: [] }; },
  setRoot(tab, page) { const t = this.tabs[tab]; t.stack = [page]; page.el.classList.add('page'); t.el.append(page.el); },
  top(tab = this.current) { const s = this.tabs[tab].stack; return s[s.length - 1]; },
  push(page, tab = this.current) {
    const t = this.tabs[tab];
    const prev = t.stack[t.stack.length - 1];
    if (prev) { prev.onHide && prev.onHide(); }
    page.el.classList.add('page', 'entering');
    t.el.append(page.el);
    t.stack.push(page);
    requestAnimationFrame(() => {
      page.el.classList.remove('entering');
      setTimeout(() => { if (prev && t.stack.includes(prev) && t.stack[t.stack.length - 1] !== prev) prev.el.classList.add('under'); }, 220);
    });
    page.onShow && page.onShow();
  },
  pop(tab = this.current) {
    const t = this.tabs[tab];
    if (t.stack.length < 2) return;
    const page = t.stack.pop();
    const prev = t.stack[t.stack.length - 1];
    prev.el.classList.remove('under');
    prev.onShow && prev.onShow();
    page.el.classList.add('leaving');
    page.onHide && page.onHide();
    setTimeout(() => { page.el.remove(); page.destroy && page.destroy(); }, 200);
  },
  popToRoot(tab = this.current) { while (this.tabs[tab].stack.length > 1) this.pop(tab); },
  show(tab) {
    if (this.current === tab) { this.popToRoot(tab); return; }
    if (this.current) { this.tabs[this.current].el.hidden = true; const p = this.top(); p && p.onHide && p.onHide(); }
    this.current = tab;
    this.tabs[tab].el.hidden = false;
    const p = this.top(tab); p && p.onShow && p.onShow();
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  },
};

export function topBar({ back, title, right = [], titleEl } = {}) {
  return h('header', { class: 'topbar' },
    h('div', { class: 'topbar-left' }, back ? h('button', { class: 'back-btn', onclick: back, 'aria-label': 'Back' }, icon('back'), h('span', null, 'Back')) : null),
    titleEl || h('h1', { class: 'topbar-title' }, title || ''),
    h('div', { class: 'topbar-right' }, right));
}

// ---- Files ----
export async function shareOrDownload(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const file = new File([blob], filename, { type: mime });
  if (navigator.canShare && /iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function pickFile(accept) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept, style: { display: 'none' } });
    input.onchange = async () => { const f = input.files[0]; input.remove(); resolve(f ? { name: f.name, text: await f.text() } : null); };
    document.body.append(input);
    input.click();
  });
}

export const fmt = n => n.toLocaleString();
