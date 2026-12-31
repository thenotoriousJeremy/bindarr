import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWishlistStore } from './wishlist.js';

const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// A fake server: records calls, answers from `handler`.
function fakeFetch(handler) {
  const calls = [];
  const fn = (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
    return handler(url, opts);
  };
  fn.calls = calls;
  return fn;
}

test('loads once, and again only when forced', async () => {
  const fetch = fakeFetch(() => reply(200, { list: null, card_ids: ['a', 'b'] }));
  const store = createWishlistStore(fetch);
  assert.equal(store.isLoaded(), false);
  await Promise.all([store.load(), store.load()]);
  assert.equal(fetch.calls.length, 1, 'concurrent loads share one request');
  assert.ok(store.has('a') && store.has('b'));
  await store.load();
  assert.equal(fetch.calls.length, 1);
  await store.load({ force: true });
  assert.equal(fetch.calls.length, 2);
});

test('add shows at once, sends every id once, and takes the server set', async () => {
  let release;
  const fetch = fakeFetch(() => new Promise(r => { release = () => r(reply(201, { added: 2, already: 0, failed: [], card_ids: ['x', 'y'] })); }));
  const store = createWishlistStore(fetch);
  let notified = 0;
  store.subscribe(() => { notified++; });
  const done = store.add(['x', 'y', 'x', null]);
  assert.ok(store.has('x') && store.has('y'), 'optimistic');
  assert.ok(notified > 0);
  assert.deepEqual(fetch.calls[0].body, { card_ids: ['x', 'y'] });
  release();
  assert.deepEqual(await done, { added: 2, already: 0, failed: [], error: null });
  assert.equal(store.size(), 2);
});

test('a selection bigger than one request is sent in parts, and a refused part is undone alone', async () => {
  // The Collection bulk bar can select every copy; the server takes 500 cards a request.
  const ids = Array.from({ length: 1201 }, (_, i) => `c${i}`);
  const fetch = fakeFetch((url, opts) => {
    const part = JSON.parse(opts.body).card_ids;
    if (part.includes('c600')) return reply(400, { error: 'At most 500 cards at a time' });
    return reply(201, { added: part.length, already: 0, failed: [], card_ids: ids.filter(id => !id.match(/^c(5\d\d|[6-9]\d\d)$/)) });
  });
  const store = createWishlistStore(fetch);
  const result = await store.add(ids);
  assert.deepEqual(fetch.calls.map(c => c.body.card_ids.length), [500, 500, 201]);
  assert.equal(result.added, 701);
  assert.equal(result.failed.length, 500);
  assert.equal(result.error, 'At most 500 cards at a time');
  assert.ok(store.has('c0') && store.has('c1200'));
  assert.ok(!store.has('c600'), 'the refused part is undone');
});

test('a refused add is undone, leaving cards already there alone', async () => {
  const fetch = fakeFetch((url, opts) => (opts.method === 'POST'
    ? reply(400, { error: 'nope' })
    : reply(200, { card_ids: ['keep'] })));
  const store = createWishlistStore(fetch);
  await store.load();
  const result = await store.add(['keep', 'new']);
  assert.equal(result.error, 'nope');
  assert.ok(store.has('keep'), 'was there before');
  assert.ok(!store.has('new'), 'undone');
});

test('a network failure undoes a remove', async () => {
  const fetch = fakeFetch((url, opts) => (opts.method === 'DELETE'
    ? Promise.reject(new Error('offline'))
    : reply(200, { card_ids: ['c1'] })));
  const store = createWishlistStore(fetch);
  await store.load();
  assert.equal(await store.remove('c1'), false);
  assert.ok(store.has('c1'));
});

test('remove escapes the id and takes the server set', async () => {
  const fetch = fakeFetch((url, opts) => (opts.method === 'DELETE'
    ? reply(200, { removed: 1, card_ids: [] })
    : reply(200, { card_ids: ['a/b'] })));
  const store = createWishlistStore(fetch);
  await store.load();
  assert.equal(await store.remove('a/b'), true);
  assert.equal(fetch.calls[1].url, '/api/lists/default/items/a%2Fb');
  assert.ok(!store.has('a/b'));
});

test('an earlier answer does not drop a heart tapped after it', async () => {
  const pending = [];
  const fetch = fakeFetch((url, opts) => new Promise(r => pending.push({ r, body: JSON.parse(opts.body) })));
  const store = createWishlistStore(fetch);
  const first = store.add(['a']);
  const second = store.add(['b']);
  // The server answers the first before it has seen the second.
  pending[0].r(reply(201, { added: 1, card_ids: ['a'] }));
  await first;
  assert.ok(store.has('b'), 'b stays while its own add is in flight');
  pending[1].r(reply(201, { added: 1, card_ids: ['a', 'b'] }));
  await second;
  assert.ok(store.has('a') && store.has('b'));
});

test('reset forgets the last account', async () => {
  const fetch = fakeFetch(() => reply(200, { card_ids: ['a'] }));
  const store = createWishlistStore(fetch);
  await store.load();
  store.reset();
  assert.equal(store.has('a'), false);
  assert.equal(store.isLoaded(), false);
  await store.load();
  assert.equal(fetch.calls.length, 2, 'the next session reads its own');
});

test('a list read before a heart was tapped does not take it off again', async () => {
  let answer;
  const fetch = fakeFetch((url, opts) => (opts.method === 'POST' ? reply(200, { added: 1, card_ids: ['a', 'b'] }) : new Promise(r => { answer = r; })));
  const store = createWishlistStore(fetch);
  const first = store.load();
  answer(await reply(200, { card_ids: ['a'] }));
  await first;
  const again = store.load({ force: true });
  await store.add(['b']);
  answer(await reply(200, { card_ids: ['a'] }));
  await again;
  assert.ok(store.has('b'));
});

test('a read that fails leaves the hearts as they were', async () => {
  let status = 200;
  const store = createWishlistStore(fakeFetch(() => reply(status, { card_ids: ['a'] })));
  await store.load();
  status = 500;
  await store.load({ force: true });
  assert.ok(store.has('a') && store.isLoaded());
});

test('without a connection, a list kept from before does not replace the hearts', async () => {
  let off = false;
  let headers = new Headers();
  const kept = { card_ids: ['a', 'c'] };   // as it was read last, before the two taps below
  const fetch = fakeFetch((url, { method = 'GET' } = {}) => {
    if (method === 'GET') return Promise.resolve({ ok: true, status: 200, headers, json: async () => kept });
    return reply(200, { card_ids: method === 'POST' ? ['a', 'b', 'c'] : ['a', 'b'] });
  });
  const store = createWishlistStore(fetch, () => off);
  await store.load();
  await store.add(['b']);
  await store.remove('c');
  const hearts = () => ['a', 'b', 'c'].filter(store.has);
  off = true;
  await store.load({ force: true });
  assert.deepEqual(hearts(), ['a', 'b'], 'offline');
  off = false;
  headers = new Headers({ 'X-Bindarr-Offline': '1' });
  await store.load({ force: true });
  assert.deepEqual(hearts(), ['a', 'b'], "the service worker's copy");
  headers = new Headers();
  await store.load({ force: true });
  assert.deepEqual(hearts(), ['a', 'c'], 'the server has the last word');
});
