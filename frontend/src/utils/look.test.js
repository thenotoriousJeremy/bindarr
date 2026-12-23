// Which look is on (look.js): from what was chosen, the game, and the device.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const asStorage = (map) => ({ getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) });
globalThis.localStorage = asStorage(store);
globalThis.sessionStorage = asStorage(new Map());
const html = new Map();
globalThis.document = { documentElement: { setAttribute: (k, v) => html.set(k, v), removeAttribute: k => html.delete(k), toggleAttribute: (k, on) => (on ? html.set(k, '') : html.delete(k)) } };
globalThis.window = { location: { pathname: '/', search: '' }, matchMedia: () => ({ matches: false, addEventListener() {} }), dispatchEvent() {}, addEventListener() {} };

const look = await import('./look.js');
const { setCurrentGame } = await import('./currentGame.js');
const { toChoice, lookFor, fromOldTheme } = look;

test('a game has its own look, or the one chosen for it, and All games is plain', () => {
  const choice = toChoice({ mode: 'game', games: { mtg: 'lcars', pokemon: 'dark' } });
  assert.deepEqual(lookFor(choice, 'lorcana', false), { look: 'lorcana', tint: '' });
  assert.deepEqual(lookFor(choice, 'mtg', false), { look: 'lcars', tint: '' });
  assert.deepEqual(lookFor(choice, 'pokemon', false), { look: 'dark', tint: 'pokemon' }, 'a plain one, with its color');
  assert.deepEqual(lookFor(choice, '', false), { look: 'light', tint: '' });
  assert.deepEqual(lookFor(choice, '', true), { look: 'dark', tint: '' });
});

test('plain stays plain, and one look for all is just that', () => {
  assert.deepEqual(lookFor(toChoice({ mode: 'plain', plain: 'light' }), 'mtg', true), { look: 'light', tint: 'mtg' });
  assert.deepEqual(lookFor(toChoice({ mode: 'one', one: 'swu' }), 'mtg', true), { look: 'swu', tint: '' });
});

test('what cannot be read is the choice nobody made', () => {
  const none = { mode: 'game', plain: 'device', one: 'lcars', games: {} };
  for (const bad of [null, 'x', [], { mode: 'x', plain: 1, one: 'nope', games: { mtg: 'nope', pokemon: 'pokemon' } }]) assert.deepEqual(toChoice(bad), none);
});

test('the theme somebody had is what they still have', () => {
  assert.equal(fromOldTheme(null), null);
  assert.equal(fromOldTheme('dark').plain, 'dark');
  assert.equal(fromOldTheme('dark').mode, 'plain');
  assert.deepEqual([fromOldTheme('lcars').mode, fromOldTheme('lcars').one], ['one', 'lcars']);

  store.set('theme', 'mtg');
  look.rereadLook();
  assert.equal(html.get('data-theme'), 'mtg');
  assert.equal(store.has('theme'), false);
  assert.equal(JSON.parse(store.get('look')).one, 'mtg');
});

test('the page follows the game and the choice, and the next one starts with it', () => {
  look.startLook();
  store.set('default_game', 'pokemon');
  setCurrentGame('pokemon');
  look.setLook({ mode: 'game' });
  assert.equal(html.get('data-theme'), 'pokemon');
  setCurrentGame('mtg');
  assert.equal(html.get('data-theme'), 'mtg');
  assert.equal(store.get('look_shown'), 'mtg');
  look.setLook({ mode: 'plain' });
  assert.equal(html.get('data-theme'), 'light');
  assert.equal(html.get('data-tint'), 'mtg');
  assert.equal(store.get('look_shown'), 'light mtg');
  assert.equal(look.linkLook(), null, "left to the visitor's device");
  look.setLook({ mode: 'one', one: 'fab' });
  assert.equal(html.has('data-tint'), false);
  assert.equal(look.linkLook(), 'fab');
});

test('a shared page is as its link says, and changes nothing here', () => {
  window.location = { pathname: '/share/abc', search: '?theme=swu' };
  look.rereadLook();
  assert.equal(html.get('data-theme'), 'swu');
  assert.equal(store.get('look_shown'), 'fab');
  window.location = { pathname: '/', search: '' };
});

test('the size of the text and less movement', () => {
  look.setTextSize('large');
  look.setLessMovement(true);
  assert.deepEqual([html.get('data-text'), html.has('data-still'), look.textSize(), look.lessMovement()], ['large', true, 'large', true]);
  look.setTextSize('normal');
  look.setLessMovement(false);
  assert.deepEqual([store.has('text_size'), html.has('data-still')], [false, false]);
});
