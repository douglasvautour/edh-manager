// App start-up: storage, first-run download, tabs.
import { h, clear, icon, nav } from './ui.js';
import { loadUserState, flush } from './store.js';
import { loadData, D } from './cards.js';
import { CardBrowser } from './browser.js';
import { deckListPage } from './decks.js';
import { gamePage } from './game.js';
import { DATA_VERSION } from './convert.js';
import { APP_VERSION } from './version.js';

const params = new URLSearchParams(location.search);
const DEV = params.get('dev') === 'sample' ? { bulkUrl: new URL('dev/sample-default-cards.json', location.href).href } : null;
const app = document.getElementById('app');
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

async function boot() {
  try {
    await loadUserState();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const ok = await loadData();
    if (ok) startApp(); else showWelcome();
  } catch (e) {
    console.error(e);
    clear(app).append(h('div', { class: 'welcome' }, h('h1', null, 'Something went wrong'), h('p', null, String(e.message || e)),
      h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Try again')));
  }
}

function logo() { return h('img', { class: 'logo', src: 'icons/icon-192.png', alt: '' }); }

function showWelcome() {
  clear(app).append(h('div', { class: 'welcome' },
    logo(),
    h('h1', null, 'EDH Manager'),
    h('p', null, 'To make searching instant and work offline, EDH Manager keeps the full card list on this device. The first download comes from Scryfall and is large (several hundred MB of data, saved much smaller), so use Wi-Fi.'),
    h('p', { class: 'muted' }, 'Card data is in English. You can add other-language printings one at a time from any card.'),
    isIOS && !isStandalone() ? h('div', { class: 'tip' }, h('strong', null, 'Tip: '), 'Add this app to your Home Screen first (Share → Add to Home Screen) and open it from there. Safari can clear data for websites you don’t visit often, but not for Home Screen apps.') : null,
    h('button', { class: 'btn primary big', onclick: startDownload }, 'Download card data')));
}

export function startDownload() {
  const bar = h('div', { class: 'progress big' }, h('span', { style: { width: '0%' } }));
  const text = h('p', { class: 'muted' }, 'Starting…');
  const overlay = h('div', { class: 'download-overlay' }, h('div', { class: 'welcome' }, logo(), h('h1', null, 'Getting card data'), bar, text,
    h('p', { class: 'muted small' }, 'Keep the app open until this finishes.')));
  document.body.append(overlay);
  let wakeLock = null;
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { wakeLock = l; }).catch(() => {});
  const worker = new Worker(new URL('./data-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = async e => {
    const m = e.data;
    if (m.type === 'progress') { text.textContent = m.text; bar.firstChild.style.width = Math.round((m.fraction || 0) * 100) + '%'; }
    else if (m.type === 'done') {
      worker.terminate(); wakeLock && wakeLock.release();
      text.textContent = 'Done! Opening…';
      bar.firstChild.style.width = '100%';
      await flush();
      setTimeout(() => location.reload(), 400);
    } else if (m.type === 'error') {
      worker.terminate(); wakeLock && wakeLock.release();
      clear(overlay).append(h('div', { class: 'welcome' }, h('h1', null, 'Download failed'), h('p', null, m.message),
        h('p', { class: 'muted' }, 'Check your connection and try again.'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary', onclick: () => { overlay.remove(); startDownload(); } }, 'Try again'),
          D.P.length ? h('button', { class: 'btn', onclick: () => overlay.remove() }, 'Cancel') : null)));
    }
  };
  worker.onerror = e => { text.textContent = 'Error: ' + (e.message || 'worker failed'); };
  worker.postMessage({ type: 'download', dev: DEV });
}

function startApp() {
  const dbTab = h('div', { class: 'tab', id: 'tab-db' });
  const deckTab = h('div', { class: 'tab', id: 'tab-decks', hidden: true });
  const gameTab = h('div', { class: 'tab', id: 'tab-game', hidden: true });
  const tabbar = h('nav', { class: 'tabbar' },
    h('button', { dataset: { tab: 'db' }, onclick: () => nav.show('db') }, icon('cards'), h('span', null, 'Cards')),
    h('button', { dataset: { tab: 'decks' }, onclick: () => nav.show('decks') }, icon('decks'), h('span', null, 'Decks')),
    h('button', { dataset: { tab: 'game' }, onclick: () => nav.show('game') }, icon('game'), h('span', null, 'Game')));
  clear(app).append(h('div', { class: 'tabs' }, dbTab, deckTab, gameTab), tabbar);
  nav.init({ db: dbTab, decks: deckTab, game: gameTab });
  const db = new CardBrowser({ title: 'Cards', settings: true });
  nav.setRoot('db', db.page);
  nav.setRoot('decks', deckListPage());
  nav.setRoot('game', gamePage());
  nav.show('db');
  if ((D.meta.version || 1) < DATA_VERSION) {
    const banner = h('div', { class: 'update-banner' },
      h('span', { class: 'grow' }, 'New in version ' + APP_VERSION + ': tokens, emblems and art cards can be tracked. Update your card data to add them.'),
      h('button', { class: 'btn small primary', onclick: () => { banner.remove(); startDownload(); } }, 'Update'),
      h('button', { class: 'icon-btn', 'aria-label': 'Later', onclick: () => banner.remove() }, icon('close')));
    app.prepend(banner);
  }
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !params.has('nosw')) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW registration failed', e));
}
boot();
