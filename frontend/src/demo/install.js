// Demo mode: no backend. Seed a fake logged-in admin and answer every /api
// request from captured JSON fixtures so the static GitHub Pages build is a
// read-only tour of the real UI. Only bundled when VITE_DEMO is set (see
// main.jsx guard) so production/mobile builds carry none of this.
import { friendsAnswer } from './friends.js';

import { demoFind } from './find.js';
import { ORIGINS, originsCards, originsPage } from './origins.js';
import { demoStats } from './stats.js';
import { demoLocations, demoPutAway } from './storage.js';

// Route = '/api/' + fixture basename with '_' -> '/'. Capture filenames were
// chosen so this mapping is exact: stats_history -> /api/stats/history,
// locations_43_compartments -> /api/locations/43/compartments, etc.
const files = import.meta.glob('./fixtures/*.json', { eager: true, import: 'default' });
const routes = {};
for (const [path, data] of Object.entries(files)) {
  const base = path.replace(/^.*\/fixtures\//, '').replace(/\.json$/, '');
  routes['/api/' + base.replace(/_/g, '/')] = data;
}

// What the search box and the numbers are worked out from.
const sample = {
  collection: routes['/api/collection'],
  locations: routes['/api/locations'],
  sets: routes['/api/sets'],
  notes: routes['/api/notes'].notes,
  history: routes['/api/stats/history'],
};

// Pretend an admin is logged in so App skips the login screen and every tab
// (including Admin) is reachable. No real token/secret involved.
localStorage.setItem('bindarr_token', 'demo');
localStorage.setItem('bindarr_user', JSON.stringify({ username: 'demo', role: 'admin' }));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// The copies a request asks for: of one game or card, or in one place
// (backend/src/routes/collection/entries.js).
const NARROWED_BY = ['game', 'card_id', 'location_id', 'compartment_id'];
const copiesFor = (query) => sample.collection.filter(row => NARROWED_BY.every(key => !query.has(key) || String(row[key] ?? 'none') === query.get(key)));

// What reaches past the collection in Riftbound, and so needs every card of Origins:
// read when it is first asked for.
const needsOrigins = (path, query) => (path === '/api/set-completion' ? query.get('set') === ORIGINS
  : /^\/api\/(find|search)(\/|$)/.test(path) && [query.get('game'), ...(query.get('games') || '').split(',')].includes('riftbound'));
async function fromOrigins(path, query) {
  const cards = originsCards((await import('./origins.json')).default);
  return json(path === '/api/set-completion' ? originsPage(cards, sample) : demoFind(path, query, { ...sample, origins: cards }) || {});
}

const orig = window.fetch.bind(window);

window.fetch = (input, opts = {}) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  // Non-API traffic (fonts, Scryfall card images) still hits the network.
  if (!url.includes('/api/')) return orig(input, opts);

  const method = (opts.method || 'GET').toUpperCase();
  const path = (url.replace(/^https?:\/\/[^/]+/, '').split('?')[0].replace(/\/+$/, '')) || '/';

  const query = new URLSearchParams(url.split('?')[1]);

  if (path.startsWith('/api/friends')) {
    const { body, status } = friendsAnswer(method, path + (url.includes('?') ? url.slice(url.indexOf('?')) : ''), routes['/api/collection']);
    return Promise.resolve(json(body, status));
  }
  if (method === 'GET' && needsOrigins(path, query)) return fromOrigins(path, query);
  if (method === 'GET' && path === '/api/collection') return Promise.resolve(json(copiesFor(query)));
  // The copies of a card that is opened.
  if (method === 'POST' && path === '/api/collection/lookup') {
    const wanted = JSON.parse(opts.body).entry_ids.map(Number);
    return Promise.resolve(json(sample.collection.filter(row => wanted.includes(row.entry_id))));
  }
  if (method === 'GET' && path === '/api/set-completion') return Promise.resolve(json({ error: "The demo doesn't have this set's cards" }, 404));
  if (method === 'GET' && (path.startsWith('/api/stats') || path === '/api/set-completion/started')) return Promise.resolve(json(demoStats(path, query, sample) || {}));
  if (method === 'GET' && path === '/api/locations') return Promise.resolve(json(demoLocations(sample)));
  if (method === 'POST' && /^\/api\/locations\/(put-away|\d+\/recommend)$/.test(path)) return Promise.resolve(json(demoPutAway(path, JSON.parse(opts.body || '{}'), sample)));
  if (method === 'GET' && routes[path]) return Promise.resolve(json(routes[path]));
  if (method === 'GET' && path.startsWith('/api/find')) return Promise.resolve(json(demoFind(path, query, sample) || {}));
  // Said where + and − are, rather than counting a card that is not kept. The same for a
  // trade.
  if (method !== 'GET' && /^\/api\/(collection(\/\d+)?$|transfers)/.test(path)) {
    return Promise.resolve(json({ error: "The demo doesn't save changes" }, 403));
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
  return Promise.resolve(json({ message: "The demo doesn't save changes" }));
};

// Persistent, dismissible banner so it's always clear this is a sample build and
// which features are inert. Injected via DOM (not React) so it needs no
// component wiring and survives tab changes.
function banner() {
  if (document.getElementById('demo-banner')) return;
  const el = document.createElement('div');
  el.id = 'demo-banner';
  el.innerHTML =
    '<span><strong>Demo</strong> &middot; Changes aren\'t saved. Scanning, adding cards, import and export are off.</span>'
    + '<button aria-label="Close">×</button>';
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
