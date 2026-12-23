// Games and currency follow the account (issue #220).
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
globalThis.window = { location: { pathname: '/', search: '' } };
globalThis.document = { documentElement: { setAttribute() {}, removeAttribute() {} } };
// The store-distributed app, which leaves Riftbound out of GAMES.
globalThis.Capacitor = { isNativePlatform: () => true };

const { applyUiPrefs, saveUiPrefs, storedPrefs } = await import('./uiPrefs.js');
const { GAMES, enabledGames, setGameEnabled, defaultGame } = await import('./games.js');
const { getCurrency } = await import('./formatPrice.js');

const ash = (ui_prefs) => ({ id: 1, username: 'ash', ui_prefs });
const misty = (ui_prefs) => ({ id: 2, username: 'misty', ui_prefs });
const list = (key) => JSON.parse(store.get(key));

beforeEach(() => store.clear());

test('the look follows the account, and a theme from before 2.0 is offered to it', () => {
  store.set('theme', 'light');
  const { look } = applyUiPrefs(ash({ currency: 'EUR' })).push;
  assert.deepEqual([look.mode, look.plain], ['plain', 'light']);
  const theirs = { mode: 'one', plain: 'device', one: 'swu', games: {} };
  assert.equal(applyUiPrefs(ash({ look: theirs, currency: 'EUR' })).push, null);
  assert.deepEqual(storedPrefs(['look']), { look: theirs });
});

test('the account\'s choices win, and applying them again changes nothing', () => {
  store.set('bindarr_currency', 'GBP');
  const user = ash({ hidden_games: ['mtg'], shown_games: ['onepiece'], default_game: 'onepiece', currency: 'EUR' });
  assert.deepEqual(applyUiPrefs(user), { gamesChanged: true, currencyChanged: true, push: null });
  assert.equal(getCurrency(), 'EUR');
  assert.equal(defaultGame(), 'onepiece');
  assert.ok(!enabledGames().includes('mtg') && enabledGames().includes('onepiece'));
  assert.equal(store.has('look'), false, 'nobody chose one');
  assert.deepEqual(applyUiPrefs(user), { gamesChanged: false, currencyChanged: false, push: null });
});

test('choices made before the account kept any are offered to it once', () => {
  setGameEnabled('mtg', false);
  store.set('bindarr_currency', 'JPY');
  const { push, gamesChanged, currencyChanged } = applyUiPrefs(ash(null));
  assert.deepEqual(push, { hidden_games: ['mtg'], shown_games: ['pokemon', 'lorcana'], currency: 'JPY' });
  assert.equal(gamesChanged || currencyChanged, false);
  assert.equal(applyUiPrefs(ash(push)).push, null);
});

test('a key the account lacks is offered, the rest come from it', () => {
  store.set('bindarr_currency', 'JPY');
  setGameEnabled('mtg', false);
  const { push } = applyUiPrefs(ash({ currency: 'EUR' }));
  assert.deepEqual(push, { hidden_games: ['mtg'], shown_games: ['pokemon', 'lorcana'] });
  assert.equal(getCurrency(), 'EUR');
});

test('nothing stored and nothing on the account: nothing happens', () => {
  assert.deepEqual(applyUiPrefs(ash(null)), { gamesChanged: false, currencyChanged: false, push: null });
  assert.deepEqual(storedPrefs(), {});
});

test('until they choose, a member sees the games they have cards of', () => {
  const result = applyUiPrefs({ ...ash(null), owned_games: ['mtg'] });
  assert.ok(result.gamesChanged);
  assert.equal(result.push, null, 'not a choice, so not saved as one');
  assert.deepEqual(enabledGames(), ['mtg']);
  applyUiPrefs({ ...misty(null), owned_games: [] });
  assert.ok(enabledGames().length > 1, 'the next account has its own');
});

test('an older server (no ui_prefs) leaves the browser alone', async () => {
  store.set('bindarr_currency', 'GBP');
  const before = [...store];
  assert.equal(applyUiPrefs({ id: 1, username: 'ash' }).push, null);
  assert.deepEqual([...store], before);
  assert.equal(await saveUiPrefs({ id: 1 }, { currency: 'EUR' }), null);
});

test('the next account on this browser gets none of the last one\'s choices', () => {
  applyUiPrefs(ash({ hidden_games: ['mtg'], shown_games: ['fab'], default_game: 'fab', currency: 'EUR' }));
  const result = applyUiPrefs(misty(null));
  assert.equal(result.push, null);
  assert.ok(result.gamesChanged && result.currencyChanged);
  assert.equal(getCurrency(), 'USD');
  assert.ok(enabledGames().includes('mtg') && !enabledGames().includes('fab'));
  assert.deepEqual(storedPrefs(), {});
  // The same user id on another server is another account.
  store.set('bindarr_currency', 'CAD');
  assert.equal(applyUiPrefs(misty(null), 'https://other.test').push, null);
});

test('the store app keeps the account\'s Riftbound choice', () => {
  assert.ok(!GAMES.some(g => g.value === 'riftbound'));
  for (const prefs of [
    { hidden_games: ['riftbound'], shown_games: [], default_game: 'riftbound' },
    { hidden_games: [], shown_games: ['riftbound'], default_game: 'riftbound' },
  ]) {
    applyUiPrefs(ash(prefs));
    assert.equal(setGameEnabled('mtg', false), true);
    assert.equal(setGameEnabled('mtg', true), true);
    const sent = storedPrefs(['hidden_games', 'shown_games']);
    assert.equal(sent.hidden_games.includes('riftbound'), prefs.hidden_games.includes('riftbound'));
    assert.equal(sent.shown_games.includes('riftbound'), prefs.shown_games.includes('riftbound'));
    assert.deepEqual(list('shown_games'), sent.shown_games);
    assert.equal(store.get('default_game'), 'riftbound');
    assert.ok(!enabledGames().includes('riftbound'));
  }
});

test('saves go out in order, and not after another account signed in', async () => {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { ui_prefs } = JSON.parse(init.body);
    sent.push([url, ui_prefs]);
    if (ui_prefs.currency === 'XXX') return new Response('{"error":"no"}', { status: 400 });
    return new Response(JSON.stringify({ user: { ui_prefs } }), { status: 200 });
  };
  try {
    applyUiPrefs(ash(null));
    const refused = saveUiPrefs(ash(null), { currency: 'XXX' });
    const saved = saveUiPrefs(ash(null), { currency: 'EUR' });
    await assert.rejects(refused, /no/);
    assert.deepEqual(await saved, { currency: 'EUR' });
    assert.deepEqual(sent.map(([url, p]) => [url, p.currency]), [['/api/auth/settings', 'XXX'], ['/api/auth/settings', 'EUR']]);

    const late = saveUiPrefs(ash(null), { currency: 'GBP' });
    applyUiPrefs(misty(null));
    assert.equal(await late, null);
    assert.equal(sent.length, 2);
  } finally {
    globalThis.fetch = original;
  }
});
