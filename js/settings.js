// Settings: card data, backup & restore, collection import/export, undo history, statistics.
import { h, clear, icon, topBar, openSheet, toast, nav, segmented, chip, pips, confirmSheet, shareOrDownload, pickFile, fmt } from './ui.js';
import { D, getPrint, IDENTITIES, mask, setName } from './cards.js';
import { state as user, act, on, undo, setStatusRaw, getStatus, STATUS_LABEL, markDirty, emit } from './store.js';
import { parseAny, resolveEntries, collectionCSV, collectionText, backupJSON } from './io.js';
import { CardBrowser } from './browser.js';
import { startDownload } from './app.js';
import { APP_VERSION } from './version.js';

const ago = t => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
};

export function openSettings() {
  const content = h('div', { class: 'scroller form settings' });
  const render = () => {
    clear(content);
    const m = D.meta || {};
    // Card data
    content.append(h('h3', { class: 'section-title' }, 'Card data'),
      h('div', { class: 'card-box' },
        h('p', null, `${fmt(D.P.length)} printings of ${fmt(D.O.length)} cards, from Scryfall.`),
        h('p', { class: 'muted' }, m.updated ? `Downloaded ${new Date(m.updated).toLocaleString()}.` : ''),
        m.cmdSource === 'local' ? h('p', { class: 'muted' }, 'Commander eligibility uses the built-in rule (Scryfall’s list could not be reached).') : null,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onclick: async () => { if (await confirmSheet('Download the latest card data from Scryfall? Use Wi-Fi; it is a large file. Your collection and decks are kept.', 'Download')) startDownload(); } }, 'Update card data'),
          h('button', { class: 'btn', onclick: clearImages }, 'Clear saved images'))));

    // Backup
    content.append(h('h3', { class: 'section-title' }, 'Backup'),
      h('div', { class: 'card-box' },
        h('p', { class: 'muted' }, 'Your collection and decks live only on this device. Back up regularly and keep the file somewhere safe, like iCloud Drive.'),
        user.settings.lastBackup ? h('p', { class: 'muted' }, `Last backup: ${new Date(user.settings.lastBackup).toLocaleString()}`) : h('p', { class: 'warn-text' }, 'You haven’t made a backup yet.'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary', onclick: doBackup }, 'Back up everything'),
          h('button', { class: 'btn', onclick: doRestore }, 'Restore from backup'))));

    // Collection import/export
    content.append(h('h3', { class: 'section-title' }, 'Collection'),
      h('div', { class: 'card-box' },
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onclick: openImportCollection }, 'Import cards…'),
          user.settings.lastImport ? h('button', { class: 'btn', onclick: () => showImportReport(user.settings.lastImport) }, 'Last import results') : null,
          h('button', { class: 'btn', onclick: () => shareOrDownload('edh-collection.csv', collectionCSV(['c']), 'text/csv') }, 'Export collection (CSV)'),
          h('button', { class: 'btn', onclick: () => shareOrDownload('edh-wishlist.csv', collectionCSV(['w']), 'text/csv') }, 'Export wishlist (CSV)'),
          h('button', { class: 'btn', onclick: () => shareOrDownload('edh-collection.txt', collectionText(['c'])) }, 'Export collection (text list)'))));

    // Undo history
    const hist = h('div', { class: 'card-box' });
    if (!user.history.length) hist.append(h('p', { class: 'muted' }, 'Nothing to undo.'));
    else {
      hist.append(h('button', { class: 'btn primary', onclick: () => { const l = undo(); if (l) toast('Undid: ' + l, false); } }, icon('undo'), ' Undo latest change'));
      hist.append(h('ol', { class: 'history' }, user.history.map((x, i) => h('li', { class: i === 0 ? 'latest' : '' }, h('span', { class: 'grow' }, x.label), h('span', { class: 'muted' }, ago(x.time))))));
      hist.append(h('p', { class: 'muted' }, 'Changes are undone newest first. The last 10 are kept.'));
    }
    content.append(h('h3', { class: 'section-title' }, 'Undo history'), hist);

    // Statistics
    content.append(h('h3', { class: 'section-title' }, 'Statistics'), statsBlock());

    content.append(h('h3', { class: 'section-title' }, 'About'),
      h('div', { class: 'card-box' },
        h('p', null, h('strong', null, `EDH Manager · Version ${APP_VERSION}`)),
        h('p', { class: 'muted' }, 'Card data and images come from Scryfall (scryfall.com). EDH Manager is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.')));
  };
  render();
  const unsub = on(render);
  const el = h('section', { class: 'form-page' }, topBar({ back: () => nav.pop(), title: 'Settings' }), content);
  nav.push({ el, destroy: unsub });
}

async function clearImages() {
  if (!('caches' in window)) return;
  await caches.delete('edhm-images');
  toast('Saved images cleared', false);
}

async function doBackup() {
  const stamp = new Date().toISOString().slice(0, 10);
  await shareOrDownload(`edh-manager-backup-${stamp}.json`, backupJSON(), 'application/json');
  user.settings.lastBackup = Date.now();
  markDirty('settings');
  emit({ type: 'settings' });
}

async function doRestore() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  let data;
  try { data = JSON.parse(f.text); } catch { toast('That file isn’t a valid backup', false); return; }
  if (!data || data.app !== 'EDH Manager') { toast('That file isn’t an EDH Manager backup', false); return; }
  if (!(await confirmSheet(`Replace your current collection and decks with this backup from ${new Date(data.exported).toLocaleString()}? You can undo this.`, 'Restore'))) return;
  act('Restored backup', { all: true }, () => {
    user.collection = new Map(Object.entries(data.collection || {}));
    user.decks = data.decks || [];
    if (data.games) { user.games = data.games; markDirty('games'); }
    if (data.extra) {
      const have = new Set(user.extra.prints.map(p => p.id));
      for (const p of data.extra.prints || []) if (!have.has(p.id)) user.extra.prints.push(p);
      const haveO = new Set(user.extra.oracles.map(o => o.id));
      for (const o of data.extra.oracles || []) if (!haveO.has(o.id)) user.extra.oracles.push(o);
      markDirty('extra');
    }
  });
  toast('Backup restored. Reloading card list…', false);
  if (data.extra && data.extra.prints && data.extra.prints.length) setTimeout(() => location.reload(), 900);
}

function openImportCollection() {
  openSheet((body, s) => {
    let as = 'c', fileText = null;
    const ta = h('textarea', { rows: 8, placeholder: '1 Sol Ring (C21) 263\n1 Lightning Bolt (4ED) 208\n\n…or paste a CSV from Moxfield, Archidekt, ManaBox or Lion’s Eye' });
    const fileLabel = h('p', { class: 'muted' });
    const status = h('p', { class: 'muted' });
    const btn = h('button', { class: 'btn primary block' }, 'Import');
    body.append(h('h2', { class: 'sheet-title' }, 'Import cards'),
      h('p', { class: 'muted' }, 'Each row marks that exact printing. Cards already marked Collection or Wishlist are left as they are, so you can import the same file again safely.'),
      h('button', { class: 'btn block', onclick: async () => {
        const f = await pickFile('.csv,.txt,text/*');
        if (!f) return;
        fileText = f.text;
        const n = parseAny(f.text).length;
        fileLabel.textContent = `${f.name} · ${fmt(n)} ${n === 1 ? 'row' : 'rows'}`;
        ta.value = ''; ta.disabled = true;
      } }, 'Choose a file…'),
      fileLabel,
      h('label', { class: 'field' }, h('span', null, 'Or paste a list or CSV'), ta),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Mark new cards as'), segmented([['c', 'Collection'], ['w', 'Wishlist']], as, v => { as = v; })),
      status, btn);
    btn.onclick = async () => {
      const entries = parseAny(fileText || ta.value);
      if (!entries.length) { status.textContent = 'No cards found in that text.'; return; }
      btn.disabled = true;
      status.textContent = 'Matching cards…';
      const r = await resolveEntries(entries, (i, n) => { status.textContent = `Matching cards… ${fmt(i)} of ${fmt(n)}`; });
      const want = new Map(); // id -> status
      for (const { p, e } of r.found) if (!want.has(p.id)) want.set(p.id, e.wish ? 'w' : as);
      const added = [], already = [];
      for (const [id, st] of want) (getStatus(id) === 'n' ? added : already).push([id, st]);
      if (added.length) act(`Imported ${added.length} cards`, { ids: added.map(x => x[0]) }, () => added.forEach(([id, st]) => setStatusRaw(id, st)));
      // Real cards marked by mistake by the earlier importer (a token with the same name)
      const suspects = [...new Set(r.suspects.map(p => p.id))].filter(id => getStatus(id) === 'c' && !want.has(id));
      const report = {
        time: Date.now(), rows: entries.length, added: added.length, already: already.length, fetched: r.fetched,
        skipped: r.skipped.map(x => ({ line: x.e.line || x.e.name, kind: x.kind })),
        missing: r.missing.map(e => e.line || e.name),
        suspects,
      };
      user.settings.lastImport = report;
      markDirty('settings');
      s.close();
      showImportReport(report);
    };
  }, { tall: true });
}

export function showImportReport(rep) {
  let unsub;
  openSheet(body => {
    const render = () => {
      clear(body);
      const list = (items, fmtItem) => h('div', { class: 'missing-list' }, items.slice(0, 300).map(x => h('div', null, fmtItem(x))), items.length > 300 ? h('div', null, `…and ${items.length - 300} more`) : null);
      body.append(h('h2', { class: 'sheet-title' }, 'Import results'),
        h('p', { class: 'muted' }, `${fmt(rep.rows)} rows · ${new Date(rep.time).toLocaleString()}`),
        h('div', { class: 'list-row static' }, h('span', { class: 'grow' }, 'Added'), h('strong', null, fmt(rep.added))),
        h('div', { class: 'list-row static' }, h('span', { class: 'grow' }, 'Already in your list (left unchanged)'), h('strong', null, fmt(rep.already))));
      if (rep.skipped.length) {
        const kinds = {};
        rep.skipped.forEach(x => { kinds[x.kind] = (kinds[x.kind] || 0) + 1; });
        const det = h('details', { class: 'report-details' },
          h('summary', null, h('span', { class: 'grow' }, 'Skipped: ' + Object.entries(kinds).map(([k, n]) => `${n} ${k.toLowerCase()}${n === 1 ? '' : 's'}`).join(', ')), h('strong', null, fmt(rep.skipped.length))),
          h('p', { class: 'muted' }, 'EDH Manager tracks cards you can put in a deck, so tokens, emblems and art cards aren’t added.'),
          list(rep.skipped, x => `${x.line} — ${x.kind}`));
        body.append(det);
      }
      if (rep.missing.length) {
        body.append(h('details', { class: 'report-details', open: true },
          h('summary', null, h('span', { class: 'grow' }, 'Not found'), h('strong', null, fmt(rep.missing.length))),
          h('p', { class: 'muted' }, 'These couldn’t be matched. Check the set code and collector number, or your connection if the file uses Scryfall IDs.'),
          list(rep.missing, x => x)));
      }
      const live = (rep.suspects || []).filter(id => getStatus(id) === 'c');
      if (live.length) {
        body.append(h('div', { class: 'card-box warn-box' },
          h('p', null, h('strong', null, `${live.length} ${live.length === 1 ? 'card was' : 'cards were'} probably marked by mistake`)),
          h('p', { class: 'muted' }, 'An earlier version of the importer matched tokens to real cards with the same name. These printings are marked Collection but aren’t in this file:'),
          list(live, id => { const p = getPrint(id); return p ? `${p.O.n} (${p.s.toUpperCase()}) ${p.cn}` : id; }),
          h('button', { class: 'btn block', onclick: () => {
            act(`Unmarked ${live.length} mistaken cards`, { ids: live }, () => live.forEach(id => setStatusRaw(id, 'n')));
            toast(`Set ${live.length} cards back to None`);
          } }, live.length === 1 ? 'Set it back to None' : `Set these ${live.length} back to None`)));
      }
    };
    render();
    unsub = on(render);
  }, { tall: true, onClose: () => unsub && unsub() });
}

// ---------- Statistics ----------
let chartStatuses = ['c', 'w', 'n'];
function statsBlock() {
  let owned = 0, wish = 0, extras = 0;
  const ownedOracles = new Set(), setsOwned = new Map();
  for (const [id, s] of user.collection) {
    const p = getPrint(id);
    if (!p) continue;
    if (s === 'c') { owned++; if (p.O.xo) extras++; else ownedOracles.add(p.O.id); setsOwned.set(p.s, (setsOwned.get(p.s) || 0) + 1); }
    else wish++;
  }
  const box = h('div', { class: 'card-box' },
    h('div', { class: 'stat-tiles' },
      tile(fmt(owned), 'Printings in collection'), tile(fmt(ownedOracles.size), 'Unique cards'),
      tile(fmt(wish), 'On wishlist'), tile(fmt(setsOwned.size), 'Sets started')),
    extras ? h('p', { class: 'muted small' }, `Printings in collection include ${fmt(extras)} ${extras === 1 ? "token, emblem or art card" : "tokens, emblems and art cards"}.`) : null,
    h('button', { class: 'list-row', onclick: () => openSetCompletion(setsOwned) }, h('span', { class: 'grow' }, 'Set completion'), icon('chevron')));

  // Commanders by colour identity
  const chartWrap = h('div', { class: 'cmd-chart' });
  const renderChart = () => {
    clear(chartWrap);
    const counts = new Map();
    const statusSet = new Set(chartStatuses);
    const seen = new Set();
    for (const p of D.P) {
      const o = p.O;
      if (!o.cmd || seen.has(o.id)) continue;
      const s = user.collection.get(p.id) || 'n';
      if (!statusSet.has(s)) continue;
      seen.add(o.id);
      counts.set(o.im, (counts.get(o.im) || 0) + 1);
    }
    const max = Math.max(1, ...counts.values());
    chartWrap.append(h('div', { class: 'chips' }, [['c', 'Collection'], ['w', 'Wishlist'], ['n', 'None']].map(([k, label]) =>
      chip(label, chartStatuses.includes(k), () => {
        chartStatuses = chartStatuses.includes(k) ? chartStatuses.filter(x => x !== k) : [...chartStatuses, k];
        renderChart();
      }))));
    chartWrap.append(h('p', { class: 'muted' }, `Unique commanders by colour identity · ${fmt(seen.size)} total. Tap a row to see them.`));
    const rows = h('div', { class: 'bars', role: 'table' });
    for (const [ci, name] of IDENTITIES) {
      const n = counts.get(mask(ci)) || 0;
      rows.append(h('button', { class: 'bar-row', role: 'row', title: `${name}: ${n}`, onclick: () => openIdentity(ci, name) },
        h('span', { class: 'bar-label', role: 'cell' }, pips(ci || 'C', 'small'), h('span', null, name)),
        h('span', { class: 'bar-track', role: 'cell' }, h('span', { class: 'bar', style: { width: (n / max * 100) + '%' } })),
        h('span', { class: 'bar-n', role: 'cell' }, fmt(n))));
    }
    chartWrap.append(rows);
  };
  renderChart();
  box.append(h('h4', { class: 'sub-title' }, 'Commanders per colour identity'), chartWrap);
  return box;
}
const tile = (v, k) => h('div', { class: 'stat-tile' }, h('span', { class: 'stat-v' }, v), h('span', { class: 'stat-k' }, k));

function openIdentity(ci, name) {
  const f = { cmdr: 'commander', colors: ci ? ci.split('') : ['C'], colorMode: 'exact', colorBasis: 'identity' };
  if (chartStatuses.length && chartStatuses.length < 3) f.status = chartStatuses.slice();
  const b = new CardBrowser({ title: `${name} commanders`, back: () => nav.pop(), presetFilter: f });
  nav.push(b.page);
}

function openSetCompletion(setsOwned) {
  let showAll = false, q = '';
  const list = h('div', { class: 'option-list' });
  const render = () => {
    clear(list);
    const ql = q.toLowerCase();
    const rows = [...D.setTotals.entries()]
      .map(([code, total]) => ({ code, total, owned: setsOwned.get(code) || 0, set: D.sets.get(code) }))
      .filter(r => (showAll || r.owned) && (!ql || r.code.includes(ql) || (r.set && r.set.n.toLowerCase().includes(ql))))
      .sort((a, b) => (b.owned / b.total) - (a.owned / a.total) || (a.set && b.set && a.set.d < b.set.d ? 1 : -1));
    if (!rows.length) list.append(h('p', { class: 'muted pad' }, 'No sets started yet. Mark cards as Collection to see progress here.'));
    for (const r of rows.slice(0, 400)) {
      const pct = r.owned / r.total * 100;
      list.append(h('button', { class: 'list-row set-row', onclick: () => { const b = new CardBrowser({ title: setName(r.code), back: () => nav.pop(), presetFilter: { sets: [r.code] } }); nav.push(b.page); } },
        h('div', { class: 'grow' },
          h('div', null, r.set ? r.set.n : r.code.toUpperCase(), h('span', { class: 'muted' }, ` ${r.code.toUpperCase()}`)),
          h('div', { class: 'progress' }, h('span', { style: { width: pct + '%' } }))),
        h('span', { class: 'set-n' }, `${r.owned}/${r.total}`, h('small', null, ` ${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`))));
    }
  };
  render();
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Search sets', oninput: e => { q = e.target.value; render(); } });
  const el = h('section', { class: 'form-page' }, topBar({ back: () => nav.pop(), title: 'Set completion' }),
    h('div', { class: 'search-row' }, h('label', { class: 'search-box' }, icon('search'), search)),
    h('div', { class: 'pad-x' }, segmented([[false, 'Sets I’ve started'], [true, 'All sets']], showAll, v => { showAll = v; render(); }, 'small')),
    h('div', { class: 'scroller form' }, list));
  nav.push({ el });
}
