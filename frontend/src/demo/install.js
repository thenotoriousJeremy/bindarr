// Demo mode: no backend. Seed a fake logged-in admin and answer every /api
// request from captured JSON fixtures so the static GitHub Pages build is a
// read-only tour of the real UI. Only bundled when VITE_DEMO is set (see
// main.jsx guard) so production/mobile builds carry none of this.

import { demoFind } from './find.js';

// Route = '/api/' + fixture basename with '_' -> '/'. Capture filenames were
// chosen so this mapping is exact: stats_history -> /api/stats/history,
// locations_43_compartments -> /api/locations/43/compartments, etc.
import { demoTimeline } from './timeline';

const files = import.meta.glob('./fixtures/*.json', { eager: true, import: 'default' });
const routes = {};
for (const [path, data] of Object.entries(files)) {
  const base = path.replace(/^.*\/fixtures\//, '').replace(/\.json$/, '');
  routes['/api/' + base.replace(/_/g, '/')] = data;
}

// What the sample collection holds of each game, for the menu at the top.
const byGame = {};
for (const { game, quantity, price_trend } of routes['/api/collection']) {
  const sum = byGame[game] || (byGame[game] = { cards: 0, value: 0 });
  sum.cards += quantity;
  sum.value += quantity * (price_trend || 0);
}
routes['/api/stats/networth'] = { byGame, currency: 'USD' };

// Pretend an admin is logged in so App skips the login screen and every tab
// (including Admin) is reachable. No real token/secret involved.
localStorage.setItem('bindarr_token', 'demo');
localStorage.setItem('bindarr_user', JSON.stringify({ username: 'demo', role: 'admin' }));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const orig = window.fetch.bind(window);

window.fetch = (input, opts = {}) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  // Non-API traffic (fonts, Scryfall card images) still hits the network.
  if (!url.includes('/api/')) return orig(input, opts);

  const method = (opts.method || 'GET').toUpperCase();
  const path = (url.replace(/^https?:\/\/[^/]+/, '').split('?')[0].replace(/\/+$/, '')) || '/';

  // The Dashboard asks the history for its detailed shape; one capture serves both.
  if (method === 'GET' && path === '/api/stats/history' && /[?&]detail=1(&|$)/.test(url)) {
    return Promise.resolve(json(demoTimeline(routes[path], routes['/api/stats'].summary.totalValue)));
  }
  if (method === 'GET' && routes[path]) return Promise.resolve(json(routes[path]));
  if (method === 'GET' && path.startsWith('/api/find')) {
    const found = demoFind(path, new URLSearchParams(url.split('?')[1]), { collection: routes['/api/collection'], locations: routes['/api/locations'] });
    return Promise.resolve(json(found || {}));
  }
  // Said where + and − are, rather than counting a card that is not kept.
  if (method !== 'GET' && /^\/api\/collection(\/\d+)?$/.test(path)) {
    return Promise.resolve(json({ error: 'Demo mode: changes are not saved.' }, 403));
  }

  if (method === 'POST' && path === '/api/notes') {
    const body = opts.body ? JSON.parse(opts.body) : {};
    return Promise.resolve(json({
      note: {
        id: Date.now(),
        user_id: 1,
        title: body.title || 'Untitled',
        body: body.body || '',
        pinned: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }
    }, 201));
  }
  if (method === 'PUT' && path.startsWith('/api/notes/')) {
    const id = parseInt(path.split('/').pop(), 10);
    const body = opts.body ? JSON.parse(opts.body) : {};
    return Promise.resolve(json({ note: { id, ...body } }));
  }
  if (method === 'DELETE' && path.startsWith('/api/notes/')) {
    return Promise.resolve(json({ success: true }));
  }

  // Writes and un-captured GETs: never persist. Return a benign empty shape so
  // views render instead of crashing. List-ish paths get [], everything else {}.
  if (method === 'GET') {
    if (path === '/api/notes') return Promise.resolve(json({ notes: [] }));
    const listish = /\/(collection|locations|decks|sets|search|users|compartments|notes|lists|tags)/.test(path);
    return Promise.resolve(json(listish ? [] : {}));
  }
  return Promise.resolve(json({ message: 'Demo mode: changes are not saved.' }));
};

// Persistent, dismissible banner so it's always clear this is a sample build and
// which features are inert. Injected via DOM (not React) so it needs no
// component wiring and survives tab changes.
function banner() {
  if (document.getElementById('demo-banner')) return;
  const el = document.createElement('div');
  el.id = 'demo-banner';
  el.innerHTML =
    '<span><strong>Demo</strong> &mdash; sample data, nothing you change is saved. '
    + 'Live features (card scanner, adding cards, import &amp; export, price sync) are disabled.</span>'
    + '<button aria-label="Dismiss">×</button>';
  el.style.cssText =
    'position:fixed;left:0;right:0;bottom:0;z-index:9999;display:flex;gap:1rem;'
    + 'align-items:center;justify-content:center;padding:0.6rem 1rem;font-size:0.85rem;'
    + 'background:#eab308;color:#1a1a1a;font-weight:600;'
    + 'box-shadow:0 -2px 12px rgba(0,0,0,0.4)';
  const btn = el.querySelector('button');
  btn.style.cssText = 'background:rgba(0,0,0,0.15);border:none;color:#1a1a1a;'
    + 'font-size:1.1rem;line-height:1;cursor:pointer;border-radius:4px;padding:0 0.5rem';
  btn.onclick = () => el.remove();
  document.body.appendChild(el);
}
if (document.body) banner();
else document.addEventListener('DOMContentLoaded', banner);
