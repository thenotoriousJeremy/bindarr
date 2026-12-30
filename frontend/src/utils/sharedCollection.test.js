// Being in somebody else's collection, on the app's side: which session a page works
// with, what the app keeps of the user, and which screens are the owner's alone.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();
const session = new Map();
globalThis.sessionStorage = { getItem: k => session.get(k) ?? null, setItem: (k, v) => session.set(k, v), removeItem: k => session.delete(k) };
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
let restarts = 0;
globalThis.location = { host: 'bindarr.test', origin: 'https://bindarr.test', href: 'https://bindarr.test/', replace: () => { restarts++; } };

const { isSuperseded, keepSession, leaveSessionFor, sessionToken, watchSession } = await import('./session.js');
const { collectionOf, goToCollection, isOwnersPage, takeGoneNotice } = await import('./sharedCollection.js');
const { loadStoredUser, saveStoredUser } = await import('./storedUser.js');
const { startWaiting, waiting } = await import('./waiting.js');
const { sectionIds } = await import('../components/settings/sections.js');

const ALEX = { id: 1, username: 'alex' };
const ROBIN = { id: 2, actor_id: 2, username: 'robin', role: 'admin', collection_of: null, helping: [ALEX], share_token: 'mine', ui_prefs: { currency: 'EUR' } };
const THERE = { ...ROBIN, id: 1, role: 'member', collection_of: ALEX };
const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });
beforeEach(() => { localStorage.clear(); session.clear(); events.length = 0; restarts = 0; keepSession('home'); });

test('a page stays with its session when another tab goes elsewhere', async () => {
  assert.equal(isSuperseded(), false);
  leaveSessionFor('there');
  assert.equal(sessionToken(), 'home', 'its requests still carry its own');
  assert.equal(isSuperseded(), true);
  await watchSession(answer(401, { code: 'session_expired' }));
  assert.equal(restarts, 1, 'refused, it starts again');
  assert.deepEqual(events, [], 'and does not log the other tab out');
});

test('a session that ended logs out, any other refusal does not', async () => {
  await watchSession(answer(401, { error: 'wrong', code: 'wrong_password' }));
  await watchSession(answer(403, { code: 'owner_only' }));
  assert.deepEqual(events, []);
  await watchSession(answer(401, { code: 'session_expired' }));
  await watchSession(answer(403, { code: 'collection_gone' }));
  assert.deepEqual(events, ['bindarr_logout', 'bindarr_collection_gone']);
});

test('going there and back keeps the person and nothing of their account', async () => {
  saveStoredUser(ROBIN);
  const sent = [];
  globalThis.fetch = async (url, options) => { sent.push([url, JSON.parse(options.body)]); return answer(200, { token: 'there' }); };
  await goToCollection(ALEX, ROBIN);
  assert.deepEqual(sent, [['/api/members/switch', { owner_id: 1 }]]);
  assert.deepEqual([localStorage.getItem('bindarr_token'), restarts], ['there', 1]);
  const there = loadStoredUser();
  assert.deepEqual([there.id, there.actor_id, there.role, there.username], [1, 2, 'member', 'robin']);
  assert.deepEqual(collectionOf(there), ALEX);
  assert.equal(there.share_token, undefined);

  await goToCollection(null, THERE, { gone: true });
  assert.deepEqual(sent[1][1], { owner_id: null });
  assert.equal(loadStoredUser().id, 2);
  assert.equal(takeGoneNotice(), 'alex');
  assert.equal(takeGoneNotice(), null, 'said once');
});

test('nothing changes when the server says no', async () => {
  saveStoredUser(ROBIN);
  globalThis.fetch = async () => answer(503, { error: 'offline', code: 'offline' });
  await assert.rejects(goToCollection(ALEX, ROBIN));
  assert.deepEqual([localStorage.getItem('bindarr_token'), loadStoredUser().id, restarts], ['home', 2, 0]);
});

test('changes made offline wait apart for each collection', async () => {
  startWaiting({ server: () => 'srv', offline: () => true, unreachable() {}, send: async () => { throw new TypeError('offline'); } });
  const change = () => waiting.handle('POST', '/api/lists/default/items', { method: 'POST', body: JSON.stringify({ card_ids: ['a'] }) });
  saveStoredUser(THERE);
  await change();
  assert.equal(waiting.items().length, 1);
  saveStoredUser(ROBIN); waiting.changed();
  assert.equal(waiting.items().length, 0, 'not in their own');
  saveStoredUser({ ...ALEX, role: 'member' }); waiting.changed();
  assert.equal(waiting.items().length, 0, "nor in the owner's, on the same browser");
  saveStoredUser(THERE); waiting.changed();
  assert.equal(waiting.items().length, 1);
  leaveSessionFor('elsewhere');
  assert.equal(await change(), null, 'a page left behind keeps nothing');
});

test('a waiting change says whose cards it is for, and stays when the login is in another collection', async () => {
  let elsewhere = true;
  const asked = [];
  startWaiting({ server: () => 'srv', offline: () => false, unreachable() {}, send: async (url, { headers }) => {
    asked.push(headers['X-Bindarr-Collection']);
    return elsewhere ? answer(409, { error: 'x', code: 'other_collection' }) : answer(200, {});
  } });
  saveStoredUser(THERE); waiting.changed();
  localStorage.setItem('bindarr_waiting:srv|1|2', JSON.stringify({ items: [{ key: 'change-0001', at: 1, do: 'want', cards: ['a'] }], ids: {}, batches: {} }));
  waiting.changed();
  await waiting.flush();
  assert.deepEqual([asked, waiting.items().length, waiting.items()[0]?.refused], [['1'], 1, undefined]);
  elsewhere = false;
  await waiting.flush();
  assert.equal(waiting.items().length, 0);
});

test("the owner's pages and settings are left out", () => {
  for (const tab of ['trades', 'friends', 'notes', 'admin']) assert.ok(isOwnersPage(tab, THERE) && !isOwnersPage(tab, ROBIN), tab);
  assert.ok(!isOwnersPage('collection', THERE));
  assert.deepEqual(sectionIds(false, true), ['look', 'games', 'prices']);
  assert.ok(sectionIds(false).includes('members') && !sectionIds(true).includes('members'), 'a phone alone has nobody to add');
});

test('the account menu offers the collections, once there is a choice', async () => {
  const { AccountEntries } = await renderer.load('/src/components/AccountMenu.jsx');
  const draw = (user) => renderer.render(AccountEntries, { user, tabs: [], page: 'dashboard', deviceMode: false, admin: false, on: {}, entry: () => ({}), close() {} });
  assert.doesNotMatch(draw({ ...ROBIN, helping: [] }), /My collection/);
  assert.match(draw(ROBIN), /aria-current="page"[^>]*>(?:(?!<\/button>).)*My collection/);
  const there = draw(THERE);
  assert.match(there, /aria-current="page"[^>]*>(?:(?!<\/button>).)*alex/);
  assert.doesNotMatch(there, /Sharing|Backup/);
});
