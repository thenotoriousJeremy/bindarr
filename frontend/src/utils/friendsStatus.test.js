import test from 'node:test';
import assert from 'node:assert/strict';
import { createFriendsStatus, showsTab } from './friendsStatus.js';

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const memory = (entries = {}) => {
  const items = new Map(Object.entries(entries));
  return { items, getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: key => items.delete(key) };
};
// A store over a list of answers; an answer may be a function or a promise.
function build(answers, storage = memory()) {
  const asked = [];
  const clock = { now: 1_000_000 };
  const store = createFriendsStatus({
    fetchFn: async (url) => { asked.push(url); const next = answers.shift(); return typeof next === 'function' ? next() : next; },
    storage: () => storage, now: () => clock.now,
  });
  let emitted = 0;
  store.subscribe(() => { emitted++; });
  return { store, asked, clock, storage, emitted: () => emitted };
}
const ON = { mode: 'on', on: true, unread: 0, requests: 0, held: 0, reactions: 0 };

test('the number adds up what is waiting, and only something new is news', async () => {
  const { store, emitted } = build([answer({ ...ON, unread: 2, requests: 1 }), answer({ ...ON, unread: 2, requests: 1 }), answer({ ...ON, unread: 5 })]);
  assert.deepEqual([store.get().mode, store.get().count], [null, 0]);
  await store.check();
  assert.deepEqual([store.get().count, store.get().news], [3, 1]);
  await store.check();
  assert.equal(emitted(), 1, 'the same answer again re-renders nothing');
  await store.check();
  assert.deepEqual([store.get().count, store.get().news], [5, 2]);
  store.set({ ...ON });
  assert.deepEqual([store.get().count, store.get().news], [0, 2], 'reading them is not news');
  store.set({ ...ON, reactions: 1 });
  assert.deepEqual([store.get().count, store.get().news], [1, 3], 'a reaction to a post of one\'s own is');
  store.set(null);
  store.set({});
  assert.equal(store.get().mode, 'on');
});

test('a server without Friends has no tab, which is remembered', async () => {
  const { store, storage } = build([answer('Cannot GET', 404), answer({ mode: 'on', on: false })]);
  assert.ok(showsTab(store.get(), 'friends'), 'shown until the server has said no');
  await store.check();
  assert.equal(store.get().mode, 'off');
  assert.ok(!showsTab(store.get(), 'friends'));
  assert.ok(showsTab(store.get(), 'notes'));
  assert.equal(build([], storage).store.get().mode, 'off', 'the next start does not show it first');
  await store.check();   // the server was updated
  assert.deepEqual([store.get().mode, store.get().on, storage.items.size], ['on', false, 0]);
});

test('an account that turned the feed off has no tab, from the start next time', async () => {
  const { store, storage } = build([answer({ mode: 'on', on: false, closed: true }), answer({ ...ON, picture: 'abc' }), answer({ mode: 'on', on: false, closed: true })]);
  await store.check();
  assert.ok(!showsTab(store.get(), 'friends'));
  assert.ok(!showsTab(build([], storage).store.get(), 'friends'), 'the tab does not flash by');
  await store.check();
  assert.deepEqual([showsTab(store.get(), 'friends'), store.get().picture], [true, 'abc'], 'on again');
  await store.check();
  store.reset();
  assert.deepEqual([showsTab(store.get(), 'friends'), store.get().picture], [true, null], 'the next account has its own choice');
});

test('no answer changes nothing', async () => {
  const { store } = build([answer({ ...ON, unread: 1 }), answer({ error: 'x' }, 500), () => { throw new TypeError('fetch failed'); }, answer({})]);
  await store.check();
  for (let i = 0; i < 3; i++) await store.check();
  assert.deepEqual([store.get().mode, store.get().count], ['on', 1]);
});

test('one question at a time, and not again right away', async () => {
  let release;
  const { store, asked, clock } = build([new Promise((resolve) => { release = resolve; }), answer(ON), answer(ON)]);
  const both = [store.check(), store.check()];
  release(answer(ON));
  await Promise.all(both);
  assert.equal(asked.length, 1);
  await store.check({ ifOlderThan: 20_000 });
  assert.equal(asked.length, 1);
  clock.now += 20_000;
  await store.check({ ifOlderThan: 20_000 });
  assert.equal(asked.length, 2);
});

test('an answer that was overtaken is dropped', async () => {
  let release;
  const { store } = build([new Promise((resolve) => { release = resolve; }), answer({ ...ON, held: 1 })]);
  const slow = store.check();
  store.set({ ...ON });              // the feed was read while it was on its way
  release(answer({ ...ON, unread: 7 }));
  await slow;
  assert.equal(store.get().count, 0);
  await store.check();
  assert.equal(store.get().held, 1, 'and the next question is asked');
});

test('signing out forgets the number, and whatever is still on its way', async () => {
  let release;
  const { store } = build([answer({ ...ON, unread: 3 }), new Promise((resolve) => { release = resolve; })]);
  await store.check();
  const slow = store.check();
  store.reset();
  release(answer({ ...ON, unread: 3 }));
  await slow;
  assert.deepEqual([store.get().mode, store.get().on, store.get().count, store.get().news], [null, false, 0, 0]);
});

test('storage that cannot be used is no reason to fail', async () => {
  const broken = createFriendsStatus({ fetchFn: async () => answer('', 404), storage: () => { throw new Error('blocked'); } });
  await broken.check();
  assert.equal(broken.get().mode, 'off');
});

test('an account with Friends on is remembered, for where the app opens', async () => {
  const storage = memory();
  const { store } = build([answer(ON), answer({ mode: 'on', on: false }), answer(ON)], storage);
  assert.equal(store.wasOn(), false);
  await store.check();
  assert.equal(build([], storage).store.wasOn(), true, 'at the next start');
  await store.check();
  assert.equal(store.wasOn(), false, 'turned off');
  await store.check();
  store.reset();
  assert.equal(store.wasOn(), false, 'the next account starts without it');
});
