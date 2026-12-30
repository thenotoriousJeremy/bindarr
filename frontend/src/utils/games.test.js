// Self-check for the hide-a-game setting (issue #26).
// Run: `node src/utils/games.test.js`
import assert from 'node:assert';

// games.js reads localStorage at call time, so a plain in-memory stand-in is
// enough — install it before importing the module.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

// The phone apps have every game the web version has. (window.Capacitor is what their
// shell brings.)
globalThis.Capacitor = { isNativePlatform: () => true };

const {
  GAMES, enabledGames, isGameEnabled, showGamePicker, gameOptions,
  setGameEnabled, setOwnedGames, addOwnedGames, defaultGame, gameLabel, takesGame,
} = await import('./games.js');

for (const game of ['riftbound', 'champions']) assert.ok(GAMES.some(g => g.value === game), game);

// --- Default: the four original games; the newer five start switched off -------
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound']);
assert.ok(showGamePicker(), 'several games means the picker is worth showing');
assert.strictEqual(gameOptions().length, 4);
assert.ok(!isGameEnabled('yugioh'), 'a game the registry starts off is off until someone switches it on');

// Switching one on shows it, in registry order, and switching it off again hides it.
assert.strictEqual(setGameEnabled('onepiece', true), true);
assert.deepStrictEqual(enabledGames(), [...['pokemon', 'mtg', 'lorcana', 'riftbound'], 'onepiece']);
assert.strictEqual(setGameEnabled('onepiece', false), true);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound']);
assert.strictEqual(setGameEnabled('notagame', true), false, 'an unknown game cannot be switched on');

// --- Hiding MTG, Lorcana & Riftbound ------------------------------------------
assert.strictEqual(setGameEnabled('riftbound', false), true);
assert.strictEqual(setGameEnabled('mtg', false), true);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'lorcana']);
assert.ok(isGameEnabled('pokemon'));
assert.ok(!isGameEnabled('mtg'));
assert.ok(isGameEnabled('lorcana'));

assert.strictEqual(setGameEnabled('lorcana', false), true);
assert.deepStrictEqual(enabledGames(), ['pokemon']);
assert.ok(!showGamePicker(), 'one game means every picker hides');
assert.deepStrictEqual(gameOptions().map(g => g.value), ['pokemon']);

// A hidden game cannot remain what views open on, even if it is still the stored
// Settings default — otherwise the collection opens filtered to invisible cards.
store.set('default_game', 'mtg');
assert.strictEqual(defaultGame(), 'pokemon', 'default falls back to a visible game');
store.set('default_game', 'pokemon');
assert.strictEqual(defaultGame(), 'pokemon');

// --- The last visible game can never be hidden --------------------------------
assert.strictEqual(setGameEnabled('pokemon', false), false, 'refused: nothing would be left');
assert.deepStrictEqual(enabledGames(), ['pokemon'], 'state unchanged after the refusal');

// --- Re-enabling brings it back -----------------------------------------------
assert.strictEqual(setGameEnabled('mtg', true), true);
assert.strictEqual(setGameEnabled('lorcana', true), true);
assert.strictEqual(setGameEnabled('riftbound', true), true);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound']);
assert.ok(showGamePicker());

// --- A corrupt stored value must not hide the whole app -----------------------
store.delete('shown_games');
store.set('hidden_games', 'not json');
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'malformed value falls back to the defaults');
store.set('hidden_games', JSON.stringify([...['pokemon', 'mtg', 'lorcana', 'riftbound', 'yugioh', 'onepiece', 'digimon', 'fab', 'swu', 'gundam', 'cyberpunk'], 'gibberish']));
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'hiding every known game falls back to the defaults');
store.set('hidden_games', JSON.stringify(['gibberish']));
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'an unknown game name hides nothing');
store.set('shown_games', 'not json');
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'a malformed shown list is ignored');

// --- A browser from before the newer games: its hidden list still applies ------
store.set('hidden_games', JSON.stringify(['mtg']));
store.delete('shown_games');
assert.deepStrictEqual(enabledGames(), ['pokemon', 'lorcana', 'riftbound'], 'old choices kept, new games off');

// --- Nothing chosen: the games there are cards of --------------------------------
store.clear();
setOwnedGames([]);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'no cards yet: the defaults');
setOwnedGames(['fab', 'mtg', 'gibberish']);
assert.deepStrictEqual(enabledGames(), ['mtg', 'fab'], 'also one the registry starts off');
store.set('shown_games', JSON.stringify(['lorcana']));
store.set('hidden_games', JSON.stringify(['fab']));
assert.deepStrictEqual(enabledGames(), ['mtg', 'lorcana'], 'a choice wins, whatever the cards say');
store.clear();
setOwnedGames(['mtg']);
store.set('hidden_games', JSON.stringify(['mtg']));
assert.deepStrictEqual(enabledGames(), ['pokemon', 'lorcana', 'riftbound'], 'the only game with cards is off: not brought back');

// Changing the list keeps what was on, cards or not.
store.clear();
setOwnedGames([]);
setGameEnabled('riftbound', false);
setOwnedGames(['pokemon']);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana']);

// While the app is open games are only added.
store.clear();
setOwnedGames([]);
addOwnedGames(['pokemon']);
assert.deepStrictEqual(enabledGames(), ['pokemon', 'mtg', 'lorcana', 'riftbound'], 'the first card takes no game away');
addOwnedGames(['pokemon', 'fab']);
assert.ok(isGameEnabled('fab') && isGameEnabled('mtg'));
setOwnedGames(['pokemon']);
store.set('hidden_games', JSON.stringify(['swu']));
addOwnedGames(['pokemon', 'swu']);
assert.deepStrictEqual(enabledGames(), ['pokemon'], 'one switched off stays off');

// As the tests below expect it.
store.clear();
store.set('hidden_games', JSON.stringify(['mtg']));

assert.strictEqual(gameLabel('mtg'), 'Magic: The Gathering');
assert.strictEqual(gameLabel('mtg', true), 'Magic');
assert.strictEqual(gameLabel('lorcana'), 'Disney Lorcana');
assert.strictEqual(gameLabel('lorcana', true), 'Lorcana');
assert.strictEqual(gameLabel('riftbound'), 'Riftbound');

// A container takes the cards of any game, or only of one.
assert.ok(takesGame({ game: 'any' }, 'mtg') && takesGame({}, 'mtg') && takesGame({ game: 'mtg' }, 'mtg'));
assert.ok(!takesGame({ game: 'pokemon' }, 'mtg'));
assert.ok(takesGame({ game: 'pokemon' }, ''), 'asked for no game in particular');

// The registry answers what a card is from its id when the row has no game.
const { gameOfCard } = await import('./games.js');
assert.strictEqual(gameOfCard({ id: 'riftbound-unl-229.2a-219' }), 'riftbound');
assert.strictEqual(gameOfCard({ id: 'base1-4' }), 'pokemon');
assert.strictEqual(gameOfCard({ id: 'not a card' }), null);

// Registry features: only Magic has preconstructed products to import (MTGJSON).
const { hasFeature, preconGames } = await import('./games.js');
assert.strictEqual(hasFeature('mtg', 'precons'), true);
assert.strictEqual(hasFeature('pokemon', 'precons'), false);
assert.strictEqual(hasFeature('notagame', 'decks'), false);
// The state above hides Magic, so no game offers a precon; showing it brings it back.
assert.deepStrictEqual(preconGames(), []);
assert.strictEqual(setGameEnabled('mtg', true), true);
assert.deepStrictEqual(preconGames(), ['mtg']);

// Marvel Champions is added by whole packs, whose cards are known: nothing to open, scan,
// grade or price.
const { hasBoosters, offersPacks, packGames, showsWorth } = await import('./games.js');
assert.strictEqual(gameOfCard({ id: 'champions-01001a' }), 'champions');
assert.deepStrictEqual([hasBoosters('champions'), hasBoosters('pokemon'), hasBoosters('')], [false, true, true], 'All games has some with boosters');
assert.deepStrictEqual([packGames(), offersPacks('')], [[], false], 'off until someone switches it on');
assert.strictEqual(setGameEnabled('champions', true), true);
assert.deepStrictEqual([packGames(), offersPacks(''), offersPacks('champions'), offersPacks('mtg')], [['champions'], true, true, false]);
// What nobody prices shows no $0.00, but a value its owner set.
assert.deepStrictEqual([showsWorth('champions', 0), showsWorth('custom', 0), showsWorth('champions', 3)], [false, false, true]);
assert.deepStrictEqual([showsWorth('pokemon', 0), showsWorth('', 0)], [true, true]);

console.log('games self-check passed');
