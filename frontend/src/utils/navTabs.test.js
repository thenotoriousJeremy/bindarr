import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPTIONAL_TABS, TABS, hiddenTabs, splitTabs, tabOf, toggleTab, isOpening } from './navTabs.js';

const hiding = (...tabs) => ({ ui_prefs: { hidden_tabs: tabs } });

test('every page is a tab until it is turned off, Home and Cards first', () => {
  const order = ['dashboard', 'collection', 'sets', 'deckbuilder', 'storage', 'sealed', 'trades', 'friends', 'notes'];
  assert.deepEqual(TABS, order);
  for (const user of [undefined, null, {}, { ui_prefs: null, nav_tabs: null }, hiding()]) {
    assert.deepEqual(splitTabs(user), { bar: order, rest: [] }, JSON.stringify(user));
  }
});

test('a tab turned off is in the account menu instead', () => {
  assert.deepEqual(splitTabs(hiding('notes', 'sealed')), {
    bar: ['dashboard', 'collection', 'sets', 'deckbuilder', 'storage', 'trades', 'friends'], rest: ['sealed', 'notes'],
  });
  assert.deepEqual(splitTabs(hiding(...OPTIONAL_TABS)).bar, ['dashboard', 'collection']);
  assert.deepEqual(hiddenTabs(hiding('dashboard', 'collection', 'chess')), [], 'Home and Cards stay, a name of a newer version is nothing');
});

test('with Friends on it comes first, on a phone too', () => {
  assert.deepEqual(splitTabs({}, { friends: true }).bar.slice(0, 3), ['friends', 'dashboard', 'collection']);
  assert.deepEqual(splitTabs({}, { friends: true, phone: true }).bar, ['friends', 'dashboard', 'collection', 'sets', 'deckbuilder']);
  assert.deepEqual(splitTabs(hiding('friends'), { friends: true }).rest, ['friends'], 'unless it is turned off');
});

test('a phone has five on its bar and the rest in the account menu', () => {
  const phone = (user) => splitTabs(user, { phone: true });
  assert.deepEqual(phone({}), { bar: ['dashboard', 'collection', 'sets', 'deckbuilder', 'storage'], rest: ['sealed', 'trades', 'friends', 'notes'] });
  // A server without Friends has no such tab, in either place.
  const shows = (tab) => tab !== 'friends';
  assert.deepEqual(splitTabs({}, { phone: true, shows }).rest, ['sealed', 'trades', 'notes']);
  assert.ok(!splitTabs({}, { shows }).bar.includes('friends'));
  // One turned off makes room for the next.
  assert.deepEqual(phone(hiding('deckbuilder')), { bar: ['dashboard', 'collection', 'sets', 'storage', 'sealed'], rest: ['deckbuilder', 'trades', 'friends', 'notes'] });
});

test('an open foldable has room for eight', () => {
  const { bar, rest } = splitTabs({}, { phone: true, wide: true, friends: true });
  assert.deepEqual(bar, ['friends', 'dashboard', 'collection', 'sets', 'deckbuilder', 'storage', 'sealed', 'trades']);
  assert.deepEqual(rest, ['notes']);
});

test('what was chosen in the old menu holds until something is chosen in this one', () => {
  assert.deepEqual(hiddenTabs({ nav_tabs: ['add-cards', 'storage', 'deckbuilder', 'notes'] }), []);
  assert.deepEqual(hiddenTabs({ nav_tabs: ['add-cards', 'storage'] }), ['deckbuilder', 'notes']);
  assert.deepEqual(hiddenTabs({ nav_tabs: [], ui_prefs: { currency: 'EUR' } }), ['deckbuilder', 'storage', 'notes']);
  assert.deepEqual(hiddenTabs({ nav_tabs: [], ...hiding() }), [], 'none turned off is a choice too');
});

test('a tab is turned off and on again', () => {
  assert.deepEqual(toggleTab({}, 'notes'), ['notes']);
  assert.deepEqual(toggleTab(hiding('notes'), 'sets'), ['sets', 'notes'], 'in the menu\'s order');
  assert.deepEqual(toggleTab(hiding('sets', 'notes'), 'sets'), ['notes']);
  assert.deepEqual(toggleTab(hiding('sets'), 'collection'), ['sets']);
  assert.deepEqual(toggleTab({ nav_tabs: ['notes'] }, 'notes'), ['deckbuilder', 'storage', 'notes'], 'starting from the old choice');
});

test('a page that is no tab itself belongs to one', () => {
  assert.equal(tabOf('numbers'), 'collection');
  assert.equal(tabOf('scan'), 'collection');
  assert.equal(tabOf('slab'), 'collection');
  assert.equal(tabOf('import'), 'collection');
  assert.equal(tabOf('precons'), 'collection');
  assert.equal(tabOf('packs'), 'collection');
  assert.equal(tabOf('sets'), 'sets');
  assert.equal(tabOf('settings'), 'settings');
});

test('a reload goes to the feed once for each browser tab, and then stays on Home', () => {
  assert.equal(isOpening('navigate', false), true);
  assert.equal(isOpening('navigate', true), true);
  assert.equal(isOpening('reload', false), true, 'reloaded to get an update');
  assert.equal(isOpening('reload', true), false, 'Home was chosen');
  assert.equal(isOpening('back_forward', false), false);
});
