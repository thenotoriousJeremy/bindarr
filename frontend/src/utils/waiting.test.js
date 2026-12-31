import test from 'node:test';
import assert from 'node:assert/strict';
import { BACK_HEADER, SENT_HEADER, createWaiting, serverAway, startWaiting, uuid } from './waiting.js';
import { readChange } from './waitingOps.js';

// A device with two cards on it and a server that does what the real one does, as far as
// this is about: it remembers keys, and can lose an answer after making the change.
function setup() {
  const store = new Map();
  const net = { off: false, loseAnswer: false, next: 100, keys: new Map(), calls: [], answer: null };
  const user = { who: 'server|1' };
  let n = 0;
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const send = async (url, { method, headers = {}, body }) => {
    if (net.off) throw new TypeError('Failed to fetch');
    const key = headers[SENT_HEADER];
    const sent = body ? JSON.parse(body) : null;
    if (headers[BACK_HEADER]) return reply(200, net.keys.has(key) ? { made: true, answer: net.keys.get(key) } : { made: false });
    if (key && net.keys.has(key)) return reply(200, net.keys.get(key));
    const said = net.answer?.({ method, url, body: sent });
    if (said && said[0] >= 400) return reply(...said);
    net.calls.push([method, url, sent]);
    let data = said ? said[1] : {};
    if (!said && method === 'PUT') data = { stack_entry_ids: [...sent.stack_entry_ids, ...Array.from({ length: sent.quantity - sent.stack_entry_ids.length }, () => net.next++)] };
    if (!said && url.endsWith('/bulk')) data = { affected: sent.entry_ids.length, ...(sent.action === 'delete' ? { trash_batch: 'T1' } : { history_batch: 'H1' }) };
    if (key) net.keys.set(key, data);
    if (net.loseAnswer) { net.loseAnswer = false; throw new TypeError('Failed to fetch'); }
    return reply(200, data);
  };
  const make = () => createWaiting({
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    owner: () => user.who, offline: () => net.off, send, now: () => 1e12, newKey: () => `key-${++n}-xxxx`,
  });
  const app = make();
  const rows = [
    { entry_id: 1, card_id: 'a', name: 'Snorlax', location_id: null, quantity: 1, condition: 'Near Mint', game: 'pokemon' },
    { entry_id: 2, card_id: 'a', name: 'Snorlax', location_id: 5, compartment_id: 50, quantity: 1, condition: 'Near Mint', game: 'pokemon' },
    { entry_id: 3, card_id: 'b', name: 'Gengar', location_id: null, quantity: 1, condition: 'Near Mint', game: 'pokemon' },
  ];
  const URL_ALL = '/api/collection?list_type=collection';
  const list = (url = URL_ALL, from = rows) => app.remember(url, from);
  list();
  const ask = async (method, url, body) => {
    const res = await app.handle(method, url, body ? { method, body: JSON.stringify(body) } : { method });
    return res && { status: res.status, ...(await res.json()) };
  };
  return { app, make, net, rows, list, ask, user, store };
}

test('a change gets its key over plain http, where crypto.randomUUID is missing', async (t) => {
  const real = globalThis.crypto;
  const plain = { getRandomValues: (array) => real.getRandomValues(array) };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: plain });
  t.after(() => Object.defineProperty(globalThis, 'crypto', { configurable: true, value: real }));
  const sent = [];
  const app = createWaiting({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, owner: () => 'server|1', offline: () => false,
    send: async (url, { headers }) => { sent.push(headers[SENT_HEADER]); return new Response('{}', { status: 200 }); },
  });
  assert.equal((await app.handle('DELETE', '/api/collection/5', { method: 'DELETE' })).status, 200);
  assert.match(sent[0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(uuid(), uuid());
});

const ids = (list) => list.map(row => row.entry_id);
const more = (n, stack) => ['PUT', `/api/collection/${stack[0]}`, { quantity: n, stack_entry_ids: stack }];

test('one more, moved and deleted offline: on the list at once, and sent in order', async () => {
  const { app, net, list, ask } = setup();
  net.off = true;
  const added = await ask(...more(3, [1, 2]));
  const [made] = added.stack_entry_ids.slice(2);
  assert.ok(made < 0);
  assert.equal(list().length, 4);
  assert.equal(list()[0].name, 'Snorlax');
  const moved = await ask('POST', '/api/collection/bulk', { entry_ids: [made, 3], action: 'move', value: 7 });
  assert.equal(moved.affected, 2);
  assert.deepEqual(ids(list('/api/collection?location_id=7', [])).sort(), [made, 3].sort());
  assert.deepEqual(ids(list('/api/collection?location_id=none', [{ entry_id: 1, location_id: null }, { entry_id: 3, location_id: null }])), [1]);
  await ask('DELETE', '/api/collection/2');
  assert.deepEqual(ids(list()).includes(2), false);
  assert.equal(net.calls.length, 0);

  net.off = false;
  assert.deepEqual(await app.flush(), { sent: 3, refused: 0, waiting: 0, settled: 0 });
  assert.deepEqual(net.calls, [
    ['PUT', '/api/collection/1', { quantity: 2, stack_entry_ids: [1] }],
    ['POST', '/api/collection/bulk', { entry_ids: [100, 3], action: 'move', value: 7 }],
    ['POST', '/api/collection/bulk', { entry_ids: [2], action: 'delete', value: null }],
  ]);
  assert.deepEqual(app.items(), []);
});

test('a change whose answer was lost is sent again and made once', async () => {
  const { app, net, ask } = setup();
  net.loseAnswer = true;
  const said = await ask(...more(2, [1]));
  assert.equal(said.status, 200);
  assert.equal(app.items().length, 1);
  await app.flush();
  assert.equal(net.calls.length, 1, 'the server made it once');
  assert.equal(app.items().length, 0);
  // And lost while the list is being sent.
  net.off = true;
  await ask(...more(2, [3]));
  net.off = false;
  net.loseAnswer = true;
  assert.equal((await app.flush()).waiting, 1);
  assert.equal((await app.flush()).sent, 1);
  assert.equal(net.calls.length, 2);
});

test('taken back after its answer was lost: undone on the server, or never made there', async () => {
  const { app, net, ask, list } = setup();
  net.loseAnswer = true;
  const lost = await ask('DELETE', '/api/collection/3');
  net.keys.set([...net.keys.keys()][0], { trash_batch: 'T9' });
  net.off = true;
  assert.equal((await ask('POST', `/api/collection/trash/${encodeURIComponent(lost.trash_batch)}/restore`)).taken_back, true);
  assert.deepEqual([app.items().length, app.left(), list().length], [0, 1, 3]);
  // An add nobody heard of, tried once in vain.
  const added = await ask(...more(2, [1]));
  net.off = false;
  await app.flush();
  assert.equal(net.calls.at(-2)[1], '/api/collection/trash/T9/restore');
  assert.deepEqual([app.left(), net.calls.at(-1)[0]], [0, 'PUT']);
  // Undo of that add, by the id it had on the screen, reaches the real copy.
  assert.equal((await ask('DELETE', `/api/collection/${added.stack_entry_ids[1]}?trash=0`)).status, 200);
  await app.flush();
  assert.deepEqual(net.calls.at(-1)[2]?.entry_ids, [100]);
});

test('a write online goes straight through with a key; behind what waits it takes its turn', async () => {
  const { app, net, ask } = setup();
  assert.equal((await ask('DELETE', '/api/collection/3')).status, 200);
  assert.deepEqual(net.calls[0].slice(0, 2), ['DELETE', '/api/collection/3']);
  assert.equal(net.keys.size, 1);
  net.off = true;
  await ask(...more(2, [1]));
  net.off = false;
  await ask('DELETE', '/api/collection/2');
  await app.flush();
  assert.deepEqual(net.calls.map(c => c[0]), ['DELETE', 'PUT', 'POST']);
});

test('the same button pressed again is one line, and less of it takes back what was never sent', async () => {
  const { app, net, ask, list } = setup();
  net.off = true;
  const one = await ask(...more(2, [1]));
  const two = await ask(...more(3, one.stack_entry_ids));
  assert.equal(app.items().length, 1);
  assert.equal(app.items()[0].makes.length, 2);
  await ask(...more(2, two.stack_entry_ids));
  assert.equal(app.items()[0].makes.length, 1);
  assert.equal(list().length, 4);
  // The undo of an add.
  const [left] = app.items()[0].makes;
  assert.equal((await ask('DELETE', `/api/collection/${left}?trash=0`)).status, 200);
  assert.deepEqual(app.items(), []);
  assert.equal(list().length, 3);
});

test('Undo takes a waiting change back, and undoes on the server one that was sent', async () => {
  const { app, net, ask, list } = setup();
  net.off = true;
  const gone = await ask('DELETE', '/api/collection/3');
  assert.equal(list().length, 2);
  assert.equal((await ask('POST', `/api/collection/trash/${encodeURIComponent(gone.trash_batch)}/restore`)).taken_back, true);
  assert.equal(list().length, 3);
  const again = await ask('DELETE', '/api/collection/3');
  net.off = false;
  await app.flush();
  await ask('POST', `/api/collection/trash/${encodeURIComponent(again.trash_batch)}/restore`);
  assert.equal(net.calls.at(-1)[1], '/api/collection/trash/T1/restore');
});

test('what the server refuses stays, with its reason, and holds nothing else up', async () => {
  const { app, net, ask, list } = setup();
  net.off = true;
  const added = await ask(...more(2, [1]));
  const made = added.stack_entry_ids[1];
  await ask('POST', '/api/collection/bulk', { entry_ids: [made], action: 'trade' });
  await ask('DELETE', '/api/collection/3');
  net.off = false;
  net.answer = ({ method }) => (method === 'PUT' ? [404, { error: 'Gone', code: 'entry_not_found' }] : null);
  assert.deepEqual(await app.flush(), { sent: 1, refused: 2, waiting: 0, settled: 0 });
  assert.deepEqual(app.items().map(one => one.refused.code), ['entry_not_found', 'not_made']);
  assert.equal(list().length, 3, 'a refused change is no longer shown as done');
  // Tried again once whatever was wrong is put right.
  net.answer = null;
  assert.equal((await app.flush({ again: true })).sent, 2);
  assert.deepEqual(app.items(), []);
});

test('a server that cannot answer now is no refusal', async () => {
  const { app, net, ask } = setup();
  net.off = true;
  await ask('DELETE', '/api/collection/3');
  net.off = false;
  for (const status of [401, 429, 503]) {
    net.answer = () => [status, {}];
    assert.deepEqual(await app.flush(), { sent: 0, refused: 0, waiting: 1, settled: 0 });
  }
});

test('a change that reached only some of its cards says so and is not made again', async () => {
  const { app, net, ask } = setup();
  net.off = true;
  await ask('POST', '/api/collection/bulk', { entry_ids: [1, 3], action: 'move', value: 9 });
  net.off = false;
  net.answer = () => [200, { affected: 1, container_full: true }];
  assert.equal((await app.flush()).refused, 1);
  assert.deepEqual(app.items()[0].refused, { code: 'partly', missed: 1, of: 2 });
  await app.flush({ again: true });
  assert.equal(net.calls.length, 1);
  assert.equal(app.takeBack(app.items()[0].key), true);
});

test('the list outlives the page and belongs to one account', async () => {
  const { app, make, net, ask, user } = setup();
  net.off = true;
  await ask('DELETE', '/api/collection/3');
  user.who = 'server|2';
  assert.deepEqual(app.items(), []);
  user.who = null;
  assert.equal(await app.handle('DELETE', '/api/collection/3'), null);
  user.who = 'server|1';
  net.off = false;
  const next = make();
  assert.equal(next.items().length, 1);
  assert.equal((await next.flush()).sent, 1);
});

test('decks and hearts show what is waiting', async () => {
  const { app, net, ask } = setup();
  net.off = true;
  await ask('POST', '/api/decks/4/cards', { card_id: 'x', quantity: 3 });
  await ask('POST', '/api/decks/4/cards', { card_id: 'x', quantity: 4 });
  await ask('POST', '/api/collection/bulk', { entry_ids: [3], action: 'add_to_deck', value: 4 });
  await ask('POST', '/api/lists/default/items', { card_ids: ['z'] });
  assert.equal(app.items().length, 3);
  // A card known only from a deck has its name on the list too, and comes back whole.
  app.remember('/api/decks/5', { id: 5, cards: [{ id: 'w', name: 'Mew', board: 'main', quantity: 1 }] });
  await ask('DELETE', '/api/decks/5/cards/w');
  assert.equal(app.items().at(-1).rows[0].name, 'Mew');
  await ask('POST', '/api/decks/5/cards', { card_id: 'w', quantity: 2 });
  assert.equal(app.items().length, 4);
  assert.deepEqual(app.remember('/api/decks/5', { id: 5, cards: [] }).cards.map(c => [c.name, c.quantity]), [['Mew', 2]]);
  const deck = app.remember('/api/decks/4', { id: 4, cards: [{ id: 'x', board: 'main', quantity: 2 }] });
  assert.deepEqual(deck.cards.map(c => [c.id, c.quantity]), [['x', 4], ['b', 1]]);
  assert.deepEqual(app.remember('/api/lists/default', { card_ids: ['y'] }).card_ids, ['y', 'z']);
});

test('reads that get no answer are answered from what the page has read', async () => {
  const { app, net, ask } = setup();
  net.off = true;
  await ask('POST', '/api/collection/edit', { entry_ids: [3], changes: { condition: 'Lightly Played', tags_add: [9] } });
  const [row] = await (await app.handle('POST', '/api/collection/lookup', { body: JSON.stringify({ entry_ids: [3] }) })).json();
  assert.equal(row.condition, 'Lightly Played');
  assert.deepEqual(row.tag_ids, [9]);
  assert.equal((await app.recalled('GET', '/api/collection/3').json()).condition, 'Lightly Played');
  assert.equal(app.recalled('GET', '/api/stats'), null);
  assert.equal((await app.recalled('GET', '/api/collection?compartment_id=50&fields=storage').json()).length, 1);
});

test('what needs the server is not kept', () => {
  const id = () => -1;
  const no = [
    ['POST', '/api/collection/3/place', { compartment_id: 1, slot: 2 }], ['PUT', '/api/collection/3', { compartment_id: 1 }],
    ['PUT', '/api/collection/3', { quantity: 2 }], ['POST', '/api/collection/edit', { entry_ids: [1], changes: { card_id: 'q' } }],
    ['POST', '/api/collection/bulk', { entry_ids: [1], action: 'purchase_split' }], ['DELETE', '/api/decks/3'],
    ['POST', '/api/collection', { card_id: 'a', sealed_unit_id: 4 }], ['POST', '/api/transfers', {}], ['GET', '/api/collection/3'],
  ];
  for (const [method, url, body] of no) assert.equal(readChange(method, url, body, id), null, `${method} ${url}`);
});

test('a set page read offline counts what is still waiting', async () => {
  const { app, net, ask } = setup();
  const answer = () => ({ cards: [
    { id: 'z', owned: 0, variants: [{ printing: 'Normal', owned: 0 }] },
    { id: 'a', owned: 2, owned_printings: { Normal: 2 }, variants: [{ printing: 'Normal', owned: 2 }] },
  ] });
  const read = () => app.remember('/api/set-completion?set=base1&game=pokemon', answer()).cards.map(c => [c.id, c.owned]);
  net.off = true;
  // A card there is no copy of yet, and a copy read before taken out.
  await ask('POST', '/api/collection', { card_id: 'z', quantity: 1, printing: 'Normal' });
  assert.deepEqual(read(), [['z', 1], ['a', 2]]);
  await ask('DELETE', '/api/collection/1');
  assert.deepEqual(read(), [['z', 1], ['a', 1]]);
  net.off = false;
  await app.flush();
  assert.deepEqual(read(), [['z', 0], ['a', 2]], 'once sent, the answer is the server\'s own');
});

test('hearts that wait are on what is read offline', async () => {
  const { app, net, ask } = setup();
  const set = () => app.remember('/api/set-completion?set=base1&game=pokemon', { cards: [{ id: 'z', wishlisted: false }, { id: 'a', wishlisted: true }, { id: 'b', wishlisted: false }] }).cards.map(c => c.wishlisted);
  const list = () => app.remember('/api/lists/default', { card_ids: ['a'] }).card_ids;
  net.off = true;
  await ask('POST', '/api/lists/default/items', { card_ids: ['z'] });
  await ask('DELETE', '/api/lists/default/items/a');
  assert.deepEqual(set(), [true, false, false]);
  assert.deepEqual(list(), ['z']);
});

test('a proxy answering for a server that is down keeps the change; Bindarr refusing does not', async () => {
  const { app, net, ask } = setup();
  net.answer = () => [502, {}];
  assert.equal((await ask('DELETE', '/api/collection/3')).status, 200);
  assert.equal(app.items().length, 1);
  net.answer = null;
  await app.flush();
  net.answer = () => [503, { error: "The card database isn't responding." }];
  assert.equal((await ask('DELETE', '/api/collection/2')).status, 503);
  assert.equal(app.items().length, 0);
});

test('Undo in another tab while this one is sending is not lost', async () => {
  const { app, make, net, ask } = setup();
  net.off = true;
  await ask('DELETE', '/api/collection/3');
  net.off = false;
  const other = make();
  net.answer = ({ method }) => {
    if (method === 'POST') { net.answer = null; other.takeBack(app.sendingKey()); }
    return null;
  };
  await app.flush();
  assert.equal(net.calls.length, 2, 'sent, then restored');
  assert.match(net.calls.at(-1)[1], /\/trash\/T1\/restore$/);
  assert.equal(app.left(), 0);
});

test('a full device stops the sending, rather than going round it for ever', async () => {
  const { app, net, ask, store } = setup();
  net.off = true;
  await ask('DELETE', '/api/collection/3');
  await ask('POST', '/api/collection/bulk', { entry_ids: [1], action: 'trade' });
  net.off = false;
  // Nothing at all can be written: nothing is sent, and it ends.
  const { set } = store;
  store.set = () => { throw new Error('QuotaExceededError'); };
  assert.equal((await app.flush()).sent, 0);
  assert.equal(net.calls.length, 0);
  // Only what takes no more room than before: the changes still go.
  store.set = (k, v) => { if (v.length > (store.get(k) || '').length) throw new Error('QuotaExceededError'); return set.call(store, k, v); };
  assert.equal((await app.flush()).sent, 2);
  assert.equal(app.items().length, 0);
});

test('a grade can be written down without a connection', async () => {
  const { app, net, list, ask } = setup();
  net.off = true;
  assert.equal((await ask('POST', '/api/collection/edit', { entry_ids: [1], changes: { grader: 'PSA', grade: 9, cert_number: '123' } })).affected, 1);
  const row = list().find(one => one.entry_id === 1);
  assert.deepEqual([row.grader, row.grade, row.cert_number], ['PSA', 9, '123']);
  await ask('POST', '/api/collection/edit', { entry_ids: [1], changes: { grader: 'Raw', grade: null, cert_number: '' } });
  assert.equal(list().find(one => one.entry_id === 1).cert_number, null);
  net.off = false;
  await app.flush();
  assert.deepEqual(net.calls[0][2].changes, { grader: 'PSA', grade: 9, cert_number: '123' });
});

test('after a backup is put back, nothing read before it stands in for an answer', async () => {
  const { app, net } = setup();
  net.off = true;
  assert.ok(app.recalled('GET', '/api/collection?list_type=collection'));
  app.forgetAll();
  assert.equal(app.recalled('GET', '/api/collection?list_type=collection'), null);
});

test('a deleted account leaves nothing waiting, and nobody else loses theirs', async () => {
  const { app, net, user, list, ask } = setup();
  net.off = true;
  await ask('DELETE', '/api/collection/1');
  assert.equal(app.items().length, 1);
  const first = user.who;
  user.who = 'server|2';
  app.dropAll();
  user.who = first;
  assert.equal(app.items().length, 1);
  app.dropAll();
  assert.equal(app.items().length, 0);
  assert.deepEqual(ids(list()), [1, 2, 3]);
});

test('the server is away without a connection, but not for a phone that has none', () => {
  let off = true;
  let phone = false;
  startWaiting({ send: async () => { throw new Error('not here'); }, server: () => '', noServer: () => phone, offline: () => off, unreachable: () => {} });
  assert.equal(serverAway(), true);
  phone = true;
  assert.equal(serverAway(), false);
  phone = false;
  off = false;
  assert.equal(serverAway(), false);
});
