// Deck construction rules: the shared table (shared/deckRules.mjs) case by case,
// then the server-side enforcement (validateDeckAddition) against a real temporary
// SQLite database. Plain node + assert: `node test/deckrules.test.js`.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-deck-rules-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const db = require('../src/db');
const { validateDeckAddition, loadRules } = require('../src/utils/deckRules');
const GAMES = require('../../shared/games.json');

// Card rows shaped the way scryfallApi.normalizeCard stores them: the whole type
// line split into words in `subtypes`, colour identity as colour names.
const typeLine = (line) => line.split(/[^A-Za-z]+/).filter(Boolean);
const mtg = (name, line, { identity = [], text = '', oracle = null, id = null } = {}) => ({
  id: id || `mtg-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name, game: 'mtg', supertype: 'MTG', subtypes: typeLine(line),
  color_identity: identity, oracle_text: text, oracle_id: oracle,
});
const inDeck = (card, quantity = 1, extra = {}) => ({ ...card, quantity, ...extra });
const commander = (card) => inDeck(card, 1, { is_commander: 1 });
const side = (card, quantity = 1) => inDeck(card, quantity, { board: 'side' });

const FOREST = mtg('Forest', 'Basic Land — Forest', { identity: ['Green'] });
const SNOW_ISLAND = mtg('Snow-Covered Island', 'Basic Snow Land — Island', { identity: ['Blue'] });
const WASTES = mtg('Wastes', 'Basic Land');
const MOUNTAIN = mtg('Mountain', 'Basic Land — Mountain', { identity: ['Red'] });
const BREEDING_POOL = mtg('Breeding Pool', 'Land — Forest Island', { identity: ['Blue', 'Green'] });
const TROPICAL_ISLAND = mtg('Tropical Island', 'Land — Forest Island', { identity: ['Blue', 'Green'] });
const DRYAD_ARBOR = mtg('Dryad Arbor', 'Land Creature — Forest Dryad', { identity: ['Green'] });
const SOL_RING = mtg('Sol Ring', 'Artifact', { text: '{T}: Add {C}{C}.', oracle: 'oracle-sol-ring' });
const RATS = mtg('Relentless Rats', 'Creature — Rat', { identity: ['Black'], text: 'Relentless Rats gets +1/+1 for each other creature you control named Relentless Rats.\nA deck can have any number of cards named Relentless Rats.' });
const DWARVES = mtg('Seven Dwarves', 'Creature — Dwarf', { identity: ['Red'], text: 'Seven Dwarves gets +1/+1 for each other creature you control named Seven Dwarves.\nA deck can have up to seven cards named Seven Dwarves.' });
const NAZGUL = mtg('Nazgûl', 'Creature — Wraith Knight', { identity: ['Black'], text: 'Deathtouch\nA deck can have up to nine cards named Nazgûl.' });
const BOLT = mtg('Lightning Bolt', 'Instant', { identity: ['Red'], text: 'Lightning Bolt deals 3 damage to any target.' });
const ELVES = mtg('Llanowar Elves', 'Creature — Elf Druid', { identity: ['Green'], text: '{T}: Add {G}.' });
const COUNTERSPELL = mtg('Counterspell', 'Instant', { identity: ['Blue'], text: 'Counter target spell.' });
const JOTUN = mtg('Jötun Grunt', 'Creature — Giant Soldier', { identity: ['White'], text: 'Cumulative upkeep—Put two cards from a single graveyard on the bottom of their owner\'s library.' });
// Commanders.
const KRENKO = mtg('Krenko, Mob Boss', 'Legendary Creature — Goblin Warrior', { identity: ['Red'], text: '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.' });
const GISHATH = mtg('Gishath, Sun\'s Avatar', 'Legendary Creature — Dinosaur Avatar', { identity: ['Red', 'Green', 'White'], text: 'Vigilance, trample, haste' });
const NIV = mtg('Niv-Mizzet, Parun', 'Legendary Creature — Dragon Wizard', { identity: ['Blue', 'Red'], text: 'This spell can\'t be countered.\nFlying' });
const THRASIOS = mtg('Thrasios, Triton Hero', 'Legendary Creature — Merfolk Wizard', { identity: ['Green', 'Blue'], text: '{4}: Scry 1, then reveal the top card of your library.\nPartner (You can have two commanders if both have partner.)' });
const TYMNA = mtg('Tymna the Weaver', 'Legendary Creature — Human Cleric', { identity: ['White', 'Black'], text: 'Lifelink\nAt the beginning of your postcombat main phase, you may pay X life.\nPartner (You can have two commanders if both have partner.)' });
const PIR = mtg('Pir, Imaginative Rascal', 'Legendary Creature — Human', { identity: ['Green'], text: 'Partner with Toothy, Imaginary Friend (When this creature enters, target player may put Toothy into their hand from their library, then shuffle.)\nIf one or more counters would be put on a permanent your team controls, that many plus one of each of those kinds of counters are put on that permanent instead.' });
const TOOTHY = mtg('Toothy, Imaginary Friend', 'Legendary Creature — Illusion', { identity: ['Blue'], text: 'Partner with Pir, Imaginative Rascal (When this creature enters, target player may put Pir into their hand from their library, then shuffle.)\nWhenever you draw a card, put a +1/+1 counter on Toothy.' });
const WILSON = mtg('Wilson, Refined Grizzly', 'Legendary Creature — Bear Warrior', { identity: ['Green'], text: 'Choose a Background (You can have a Background as a second commander.)\nReach, trample\nWard {2}' });
const NOBLE_HERITAGE = mtg('Noble Heritage', 'Legendary Enchantment — Background', { identity: ['White'], text: 'At the beginning of combat on your turn, put a +1/+1 counter on each creature you control.' });
const BJORNA = mtg('Bjorna, Nightfall Alchemist', 'Legendary Creature — Human Wizard', { identity: ['Blue', 'Red'], text: 'Friends forever (You can have two commanders if both have friends forever.)' });
const LAEZEL = mtg('Lae\'zel, Vlaakith\'s Champion', 'Legendary Creature — Gith Warrior', { identity: ['White'], text: 'If you would put one or more counters on a creature or planeswalker you control, put that many plus one instead.\nChoose a Background' });
const IMOEN = mtg('Imoen, Mystic Trickster', 'Legendary Creature — Human Wizard', { identity: ['Blue'], text: 'Friends forever (You can have two commanders if both have friends forever.)' });
const DONNA = mtg('Donna Noble', 'Legendary Creature — Human', { identity: ['Red'], text: 'Whenever Donna Noble or a creature you control is dealt damage, Donna Noble deals that much damage to target opponent.\nDoctor\'s companion (You can have two commanders if the other is the Doctor.)' });
const TENTH_DOCTOR = mtg('The Tenth Doctor', 'Legendary Creature — Time Lord Doctor', { identity: ['Red', 'Green', 'Blue'], text: 'Allons-y! — Whenever you expend 4, ...' });
const GOBLIN = mtg('Goblin Guide', 'Creature — Goblin Scout', { identity: ['Red'], text: 'Haste' });
// Marvel Champions cards, with the facts MarvelCDB gives of them.
const ch = (name, type, aspect, facts = {}, traits = []) => ({
  id: `champions-${name}`, oracle_id: `champions-${name}`, name, game: 'champions', supertype: type, subtypes: traits, types: [aspect], attributes: JSON.stringify(facts),
});
const SPIDER = { set_code: 'spider_man', set_type: 'hero', deck_limit: 13 };
const SPIDEY = ch('Spider-Man (Peter Parker)', 'Hero', 'Hero', { ...SPIDER, own_cards: 15 });
// `n` cards of an aspect, up to three of each.
const chCards = (aspect, n, name = 'Card') => Array.from({ length: Math.ceil(n / 3) }, (_, i) => inDeck(ch(`${aspect} ${name} ${i}`, 'Support', aspect), Math.min(3, n - 3 * i)));
const TEFERI = mtg('Teferi, Master of Time', 'Legendary Planeswalker — Teferi', { identity: ['Blue'], text: 'You may activate loyalty abilities of Teferi on any player\'s turn any time you could cast an instant.' });
const GRIST = mtg('Grist, the Hunger Tide', 'Legendary Planeswalker — Grist', { identity: ['Black', 'Green'], text: 'As long as Grist isn\'t on the battlefield, it\'s a 1/1 Insect creature in addition to its other types.\nGrist, the Hunger Tide can be your commander.' });

// A complete, legal Commander deck around a single commander: the commander,
// `extra`, and basic lands (Forests unless told otherwise) up to 100.
const commanderDeck = (lead, extra = [], land = FOREST) => {
  const extraCount = extra.reduce((s, c) => s + c.quantity, 0);
  return [commander(lead), ...extra, inDeck(land, 99 - extraCount)];
};
const codes = (warnings) => warnings.map(w => w.code);

async function testRuleTable() {
  const R = await loadRules();
  const commanderRules = R.rulesFor('mtg', 'Commander / EDH');
  const modern = R.rulesFor('mtg', 'Modern');
  const warn = (format, cards) => R.deckWarnings({ game: 'mtg', format, cards });
  const champions = (cards) => R.deckWarnings({ game: 'champions', format: 'Standard', cards });

  const GOBLIN_TOKEN = mtg('Goblin', 'Token Creature — Goblin', { identity: ['Red'] });
  const EMBLEM = mtg('Elspeth, Knight-Errant Emblem', 'Emblem — Elspeth');
  const sixtyBolts = Array.from({ length: 15 }, (_, i) => inDeck(mtg(`Spell ${i}`, 'Instant'), 4));

  const cases = [
    // --- Tokens and emblems ride in a Magic list outside the deck (#184) ---
    ['a token creature is a token, not a deck creature', () => assert.strictEqual(R.isMtgToken(GOBLIN_TOKEN), true)],
    ['an emblem is outside the deck', () => assert.strictEqual(R.isOutsideDeck(EMBLEM, 'mtg'), true)],
    ['a creature card is not a token', () => assert.strictEqual(R.isMtgToken(ELVES), false)],
    ['only Magic keeps tokens outside the deck', () => assert.strictEqual(R.isOutsideDeck(GOBLIN_TOKEN, 'pokemon'), false)],
    ['tokens have no copy limit', () => assert.strictEqual(R.copyLimit(GOBLIN_TOKEN, modern), Infinity)],
    ['tokens do not count toward the size', () =>
      assert.deepStrictEqual(codes(warn('Modern', [...sixtyBolts, inDeck(GOBLIN_TOKEN, 6)])), [])],
    ['tokens are not judged against the commander\'s colours', () => {
      const deck = [commander(mtg('Talrand, Sky Summoner', 'Legendary Creature — Merfolk Wizard', { identity: ['Blue'] })),
        ...Array.from({ length: 99 }, (_, i) => inDeck(mtg(`Island Card ${i}`, 'Instant', { identity: ['Blue'] }))),
        inDeck(GOBLIN_TOKEN, 3)];
      assert.deepStrictEqual(codes(warn('Commander / EDH', deck)), []);
    }],

    // --- What counts as a basic land ---
    ['Forest (Basic Land — Forest) is a basic land', () => assert.strictEqual(R.isBasicLand(FOREST), true)],
    ['Snow-Covered Island (Basic Snow Land) is a basic land', () => assert.strictEqual(R.isBasicLand(SNOW_ISLAND), true)],
    ['Wastes (Basic Land, no land type) is a basic land', () => assert.strictEqual(R.isBasicLand(WASTES), true)],
    ['Breeding Pool (Land — Forest Island) is NOT basic', () => assert.strictEqual(R.isBasicLand(BREEDING_POOL), false)],
    ['Tropical Island (Land — Forest Island) is NOT basic', () => assert.strictEqual(R.isBasicLand(TROPICAL_ISLAND), false)],
    ['Dryad Arbor (Land Creature — Forest Dryad) is NOT basic', () => assert.strictEqual(R.isBasicLand(DRYAD_ARBOR), false)],
    ['a row cached without a type line falls back to the basic names', () => {
      assert.strictEqual(R.isBasicLand({ name: 'Forest', subtypes: '[]' }), true);
      assert.strictEqual(R.isBasicLand({ name: 'Breeding Pool', subtypes: '[]' }), false);
    }],
    ['type words arrive as a JSON string from the database too', () =>
      assert.strictEqual(R.isBasicLand({ ...FOREST, subtypes: JSON.stringify(FOREST.subtypes) }), true)],

    // --- Copy limits ---
    ['Commander is singleton: Sol Ring limit 1', () => assert.strictEqual(R.copyLimit(SOL_RING, commanderRules), 1)],
    ['Modern allows four: Sol Ring limit 4', () => assert.strictEqual(R.copyLimit(SOL_RING, modern), 4)],
    ['basic lands are unlimited in Commander', () => assert.strictEqual(R.copyLimit(FOREST, commanderRules), Infinity)],
    ['snow basics are unlimited too', () => assert.strictEqual(R.copyLimit(SNOW_ISLAND, commanderRules), Infinity)],
    ['a shockland is singleton in Commander', () => assert.strictEqual(R.copyLimit(BREEDING_POOL, commanderRules), 1)],
    ['a shockland is a four-of in Modern', () => assert.strictEqual(R.copyLimit(BREEDING_POOL, modern), 4)],
    ['Relentless Rats: any number, read from its text', () => assert.strictEqual(R.copyLimit(RATS, commanderRules), Infinity)],
    ['Relentless Rats cached without text: the fallback list still exempts it', () =>
      assert.strictEqual(R.copyLimit({ ...RATS, oracle_text: null }, commanderRules), Infinity)],
    ['a new any-number card is caught from its text alone', () =>
      assert.strictEqual(R.copyLimit(mtg('Swarm of Tests', 'Creature — Insect', { text: 'A deck can have any number of cards named Swarm of Tests.' }), commanderRules), Infinity)],
    ['Seven Dwarves: up to seven, even in Commander', () => assert.strictEqual(R.copyLimit(DWARVES, commanderRules), 7)],
    ['Nazgûl: up to nine', () => assert.strictEqual(R.copyLimit(NAZGUL, commanderRules), 9)],
    ['Nazgul spelled without the accent, no text: still nine', () =>
      assert.strictEqual(R.copyLimit(mtg('Nazgul', 'Creature — Wraith Knight', { text: null }), commanderRules), 9)],
    ['an accented name that is NOT exempt stays singleton', () => assert.strictEqual(R.copyLimit(JOTUN, commanderRules), 1)],
    ['Pokémon: basic Energy unlimited, Special Energy four', () => {
      const std = R.rulesFor('pokemon', 'Standard');
      assert.strictEqual(R.copyLimit({ name: 'Fire Energy', supertype: 'Energy', subtypes: '["Basic"]', game: 'pokemon' }, std), Infinity);
      assert.strictEqual(R.copyLimit({ name: 'Double Turbo Energy', supertype: 'Energy', subtypes: '["Special"]', game: 'pokemon' }, std), 4);
      assert.strictEqual(R.copyLimit({ name: 'Pikachu', supertype: 'Pokémon', subtypes: '["Basic"]', game: 'pokemon' }, std), 4);
    }],
    ['Lorcana: four of a full name, no exemptions', () =>
      assert.strictEqual(R.copyLimit({ name: 'Mickey Mouse - Brave Little Tailor', supertype: 'Character', subtypes: [], game: 'lorcana' }, R.rulesFor('lorcana', 'Core (Constructed)')), 4)],

    // --- Commander deck warnings ---
    ['a complete legal Commander deck has no warnings', () =>
      assert.deepStrictEqual(warn('Commander / EDH', commanderDeck(KRENKO, [inDeck(SOL_RING), inDeck(GOBLIN)], MOUNTAIN)), [])],
    ['two printings of Sol Ring break singleton by name', () => {
      const other = { ...SOL_RING, id: 'mtg-sol-ring-c21' };
      const w = warn('Commander / EDH', commanderDeck(KRENKO, [inDeck(SOL_RING), inDeck(other)]));
      assert.deepStrictEqual(w.filter(x => x.code === 'copy_limit'), [{ code: 'copy_limit', name: 'Sol Ring', count: 2, limit: 1 }]);
    }],
    ['thirty Relentless Rats are fine', () =>
      assert.deepStrictEqual(codes(R.deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [commander(mtg('Marrow-Gnawer', 'Legendary Creature — Rat Rogue', { identity: ['Black'], text: 'Fear' })), inDeck(RATS, 30), inDeck(mtg('Swamp', 'Basic Land — Swamp', { identity: ['Black'] }), 69)] })), [])],
    ['99 cards is one short of 100', () => {
      const w = warn('Commander / EDH', [commander(KRENKO), inDeck(MOUNTAIN, 98)]);
      assert.deepStrictEqual(w, [{ code: 'size_exact', expected: 100, actual: 99 }]);
    }],
    ['the commander counts toward the 100', () => {
      const w = warn('Commander / EDH', [commander(KRENKO), inDeck(MOUNTAIN, 99)]);
      assert.deepStrictEqual(w, []);
    }],
    ['no commander chosen is reported, once', () =>
      assert.deepStrictEqual(codes(warn('Commander / EDH', [inDeck(FOREST, 100)])), ['commander_missing'])],
    ['a non-legendary creature cannot lead', () =>
      assert.ok(codes(warn('Commander / EDH', commanderDeck(GOBLIN))).includes('commander_not_legal'))],
    ['a planeswalker leads in Commander only when its text says so', () => {
      assert.ok(codes(warn('Commander / EDH', commanderDeck(TEFERI))).includes('commander_not_legal'));
      assert.ok(!codes(warn('Commander / EDH', commanderDeck(GRIST))).includes('commander_not_legal'));
    }],
    ['in Brawl any legendary planeswalker leads', () =>
      assert.ok(!codes(warn('Brawl', commanderDeck(TEFERI))).includes('commander_not_legal'))],
    ['a green card in an Izzet deck is outside its colour identity', () => {
      const w = warn('Commander / EDH', commanderDeck(NIV, [inDeck(COUNTERSPELL), inDeck(ELVES)]));
      const ci = w.find(x => x.code === 'color_identity');
      assert.deepStrictEqual(ci, { code: 'color_identity', identity: ['U', 'R'], cards: [{ name: 'Llanowar Elves', colors: ['G'] }, { name: 'Forest', colors: ['G'] }] });
    }],
    ['a colourless artifact fits any identity', () =>
      assert.ok(!codes(warn('Commander / EDH', commanderDeck(KRENKO, [inDeck(SOL_RING)], MOUNTAIN))).includes('color_identity'))],
    ['a basic land carries its colour: Forest is off-colour under mono-red', () => {
      const w = warn('Commander / EDH', commanderDeck(KRENKO));
      assert.deepStrictEqual(w.find(x => x.code === 'color_identity').cards, [{ name: 'Forest', colors: ['G'] }]);
    }],
    ['identity accepts letters as well as names', () =>
      assert.deepStrictEqual([...R.colorIdentity({ color_identity: '["W","Blue","Colorless"]' })], ['W', 'U'])],

    // --- Partners and Backgrounds ---
    ['Thrasios + Tymna (both Partner) are a legal pair, and pool their colours', () => {
      const w = warn('Commander / EDH', [commander(THRASIOS), commander(TYMNA), inDeck(FOREST, 50), inDeck(mtg('Plains', 'Basic Land — Plains', { identity: ['White'] }), 48)]);
      assert.deepStrictEqual(w, []);
    }],
    ['a red card is outside a Thrasios + Tymna deck', () => {
      const w = warn('Commander / EDH', [commander(THRASIOS), commander(TYMNA), inDeck(BOLT), inDeck(FOREST, 97)]);
      assert.deepStrictEqual(w.find(x => x.code === 'color_identity').cards, [{ name: 'Lightning Bolt', colors: ['R'] }]);
    }],
    ['"Partner with" pairs only with the card it names', () => {
      assert.strictEqual(R.isLegalPair(PIR, TOOTHY), true);
      assert.strictEqual(R.isLegalPair(PIR, THRASIOS), false);
    }],
    ['Choose a Background pairs with a Background, in either order', () => {
      assert.strictEqual(R.isLegalPair(WILSON, NOBLE_HERITAGE), true);
      assert.strictEqual(R.isLegalPair(NOBLE_HERITAGE, LAEZEL), true);
    }],
    ['a Background beside a legend that does not choose one is not a pair', () =>
      assert.strictEqual(R.isLegalPair(NOBLE_HERITAGE, KRENKO), false)],
    ['a Background cannot lead alone', () =>
      assert.ok(codes(warn('Commander / EDH', commanderDeck(NOBLE_HERITAGE))).includes('commander_not_legal'))],
    ['Friends forever pairs with friends forever', () => assert.strictEqual(R.isLegalPair(BJORNA, IMOEN), true)],
    ["Doctor's companion pairs with a Time Lord Doctor", () => assert.strictEqual(R.isLegalPair(DONNA, TENTH_DOCTOR), true)],
    ['two arbitrary legends are not a pair', () => {
      const w = warn('Commander / EDH', [commander(KRENKO), commander(GISHATH), inDeck(MOUNTAIN, 98)]);
      assert.deepStrictEqual(w.filter(x => x.code === 'commander_pair'), [{ code: 'commander_pair', names: ['Krenko, Mob Boss', "Gishath, Sun's Avatar"] }]);
    }],
    ['three commanders is too many', () => {
      const w = warn('Commander / EDH', [commander(THRASIOS), commander(TYMNA), commander(KRENKO), inDeck(FOREST, 97)]);
      assert.ok(w.some(x => x.code === 'commander_too_many' && x.count === 3 && x.max === 2));
    }],
    ['a pair is not judged from rows whose text was never cached', () => {
      const w = warn('Commander / EDH', [commander({ ...KRENKO, oracle_text: null }), commander({ ...GISHATH, oracle_text: null }), inDeck(FOREST, 98)]);
      assert.ok(!codes(w).includes('commander_pair'));
    }],

    // --- Other formats and games ---
    ['Modern: 59 cards is short, 75 is fine', () => {
      assert.deepStrictEqual(warn('Modern', [inDeck(BOLT, 4), inDeck(MOUNTAIN, 55)]), [{ code: 'size_min', min: 60, actual: 59 }]);
      assert.deepStrictEqual(warn('Modern', [inDeck(BOLT, 4), inDeck(MOUNTAIN, 71)]), []);
    }],
    ['Modern: a fifth Lightning Bolt across printings', () => {
      const w = warn('Modern', [inDeck(BOLT, 3), inDeck({ ...BOLT, id: 'mtg-bolt-2' }, 2), inDeck(MOUNTAIN, 55)]);
      assert.deepStrictEqual(w, [{ code: 'copy_limit', name: 'Lightning Bolt', count: 5, limit: 4 }]);
    }],
    ['constructed formats have no command zone', () =>
      assert.ok(!codes(warn('Standard', [inDeck(BOLT, 4), inDeck(FOREST, 56)])).some(c => c.startsWith('commander')))],
    ['Pokémon decks are exactly 60', () => {
      const pika = { id: 'pika', name: 'Pikachu', supertype: 'Pokémon', subtypes: '["Basic"]', game: 'pokemon' };
      const fire = { id: 'fire', name: 'Fire Energy', supertype: 'Energy', subtypes: '["Basic"]', game: 'pokemon' };
      assert.deepStrictEqual(R.deckWarnings({ game: 'pokemon', format: 'Standard', cards: [inDeck(pika, 4), inDeck(fire, 56)] }), []);
      assert.deepStrictEqual(R.deckWarnings({ game: 'pokemon', format: 'Standard', cards: [inDeck(pika, 4), inDeck(fire, 57)] }), [{ code: 'size_exact', expected: 60, actual: 61 }]);
    }],
    ['Lorcana decks are 60 or more', () => {
      const mickey = { id: 'l1', name: 'Mickey Mouse - Brave Little Tailor', supertype: 'Character', subtypes: [], game: 'lorcana' };
      assert.deepStrictEqual(R.deckWarnings({ game: 'lorcana', format: 'Core (Constructed)', cards: [inDeck(mickey, 4)] }), [{ code: 'size_min', min: 60, actual: 4 }]);
    }],
    ['format names: EDH is Commander, an unknown one gets the game rules', () => {
      assert.strictEqual(R.rulesFor('mtg', 'EDH').format, 'Commander / EDH');
      assert.strictEqual(R.rulesFor('mtg', 'commander').copies, 1);
      const kitchen = R.rulesFor('mtg', 'Kitchen Table');
      assert.deepStrictEqual([kitchen.copies, kitchen.size, kitchen.commander], [4, { min: 60 }, null]);
    }],
    ['format lists and defaults come from the table', () => {
      assert.strictEqual(R.defaultFormat('mtg'), 'Commander / EDH');
      assert.ok(R.formatNames('mtg').includes('Brawl'));
      assert.deepStrictEqual(
        [R.defaultTargetSize('mtg', 'Commander / EDH'), R.defaultTargetSize('mtg', 'Brawl'), R.defaultTargetSize('mtg', 'Modern'), R.defaultTargetSize('pokemon', 'Standard'), R.defaultTargetSize('lorcana', 'Casual')],
        [100, 100, 60, 60, 60]
      );
    }],

    // --- What "any printing" means per game ---
    ['MTG: another printing with the same oracle id is the same card', () => {
      const a = { card_id: 'mtg-a', name: 'Sol Ring', oracle_id: 'o1' };
      assert.strictEqual(R.sameCard(a, { card_id: 'mtg-b', name: 'Sol Ring', oracle_id: 'o1' }, 'mtg', true), true);
      assert.strictEqual(R.sameCard(a, { card_id: 'mtg-b', name: 'Sol Ring', oracle_id: 'o1' }, 'mtg', false), false);
      assert.strictEqual(R.sameCard(a, { card_id: 'mtg-c', name: 'Sol Ring', oracle_id: 'o2' }, 'mtg', true), false);
    }],
    ['MTG: a row without an oracle id yet is matched by name', () =>
      assert.strictEqual(R.sameCard({ card_id: 'mtg-a', name: 'Sol Ring', oracle_id: 'o1' }, { card_id: 'mtg-old', name: 'Sol Ring', oracle_id: null }, 'mtg', true), true)],
    ['Lorcana: the same full name is the same card; another version is not', () => {
      const tailor = { card_id: 'l1', name: 'Mickey Mouse - Brave Little Tailor' };
      assert.strictEqual(R.sameCard(tailor, { card_id: 'l2', name: 'Mickey Mouse - Brave Little Tailor' }, 'lorcana', true), true);
      assert.strictEqual(R.sameCard(tailor, { card_id: 'l3', name: 'Mickey Mouse - True Friend' }, 'lorcana', true), false);
    }],
    // --- Gundam: the copy limit is per card NUMBER, and Resources are exempt ---
    ['Gundam: two Units both called Gundam are different cards; a parallel is the same card', () => {
      const unit = (number, extra = {}) => ({ id: `gundam-${number}`, name: 'Gundam', number, supertype: 'Unit', subtypes: [], game: 'gundam', ...extra });
      const resource = { id: 'gundam-res', name: 'Resource', number: 'R-001', supertype: 'Resource', subtypes: [], game: 'gundam' };
      const deck = (cards) => R.deckWarnings({ game: 'gundam', format: 'Standard', cards });
      // `n` more cards, four of each of as many Zaku numbers as it takes.
      const filler = (n) => Array.from({ length: Math.ceil(n / 4) }, (_, i) =>
        inDeck(unit(`GD01-${100 + i}`, { name: 'Zaku II' }), Math.min(4, n - i * 4)));
      // 4 + 4 of two different "Gundam" Units, 42 more and the 10-card resource deck: legal.
      assert.deepStrictEqual(deck([inDeck(unit('GD01-001'), 4), inDeck(unit('GD01-008'), 4),
        ...filler(42), inDeck(resource, 10)]), []);
      // A fifth GD01-001, the parallel printing included, is one too many.
      assert.deepStrictEqual(deck([inDeck(unit('GD01-001'), 3), inDeck(unit('gd01-001', { id: 'gundam-p', name: 'Gundam (Parallel)' }), 2),
        ...filler(45)]), [{ code: 'copy_limit', name: 'Gundam', count: 5, limit: 4 }]);
      // The size rule is the main deck's: Resources do not count toward it, so 40
      // Units and 10 Resources is ten short, not a legal 50.
      assert.deepStrictEqual(deck([...filler(40), inDeck(resource, 10)]), [{ code: 'size_exact', expected: 50, actual: 40 }]);
      assert.deepStrictEqual(deck([inDeck(unit('GD01-001'), 4)]), [{ code: 'size_exact', expected: 50, actual: 4 }]);
      assert.strictEqual(R.sameCard({ card_id: 'gundam-1', name: 'Gundam', number: 'GD01-001' },
        { card_id: 'gundam-2', name: 'Gundam (Parallel)', number: 'GD01-001' }, 'gundam', true), true);
      assert.strictEqual(R.sameCard({ card_id: 'gundam-1', name: 'Gundam', number: 'GD01-001' },
        { card_id: 'gundam-3', name: 'Gundam', number: 'GD01-008' }, 'gundam', true), false);
      // A new deck targets the whole list: 50 and the 10 Resources.
      assert.deepStrictEqual([R.defaultFormat('gundam'), R.defaultTargetSize('gundam', 'Standard')], ['Standard', 60]);
    }],
    ['Yu-Gi-Oh!: warnings count printings that differ only by suffix as one card, as additions do', () => {
      const dm = (id, name) => ({ id, name, supertype: 'Normal Monster', subtypes: [], game: 'yugioh' });
      const w = R.deckWarnings({ game: 'yugioh', format: 'Advanced', cards: [
        inDeck(dm('yugioh-1', 'Dark Magician'), 2), inDeck(dm('yugioh-2', 'Dark Magician (Alternate Art)'), 2),
        inDeck(dm('yugioh-3', 'Pot of Greed'), 36)] });
      assert.deepStrictEqual(w.filter(x => x.code === 'copy_limit').map(x => [x.count, x.limit]), [[4, 3], [36, 3]]);
    }],
    // --- Cyberpunk TCG: 3 Legends ride outside a 40-50 main deck (rules 7.3) ---
    ['Cyberpunk TCG: Legends ride outside the size, and name plus subtitle is one card (7.3.3)', () => {
      const legend = (name) => ({ id: `cyberpunk-${name}`, name, number: '071', supertype: 'Legend', subtypes: [], game: 'cyberpunk' });
      const unit = (name, extra = {}) => ({ id: `cyberpunk-${name}`, name, number: '042', supertype: 'Unit', subtypes: [], game: 'cyberpunk', ...extra });
      const deck = (cards) => R.deckWarnings({ game: 'cyberpunk', format: 'Standard', cards });
      // `n` different named cards, one copy each.
      const filler = (n) => Array.from({ length: n }, (_, i) => inDeck(unit(`Card ${i + 1}`)));
      // 3 Legends + 40 singles: legal, and the Legends do not count toward the size.
      assert.deepStrictEqual(deck([legend('Goro'), legend('Saburo'), legend('Yorinobu'), ...filler(40)]), []);
      // One less main-deck card, and 3 Legends + 51.
      assert.deepStrictEqual(deck([legend('Goro'), legend('Saburo'), legend('Yorinobu'), ...filler(39)]), [{ code: 'size_min', min: 40, actual: 39 }]);
      assert.deepStrictEqual(deck([legend('Goro'), legend('Saburo'), legend('Yorinobu'), ...filler(51)]), [{ code: 'size_max', max: 50, actual: 51 }]);
      // A fourth copy of a named card is one too many.
      assert.deepStrictEqual(deck([inDeck(unit('Blizzard Bear'), 4), ...filler(36)]), [{ code: 'copy_limit', name: 'Blizzard Bear', count: 4, limit: 3 }]);
      // 7.3.3 counts a card with an identical name and subtitle together, "even if
      // they have different card numbers": the Epic printing shares its base
      // card's limit, and four of the pair together is one too many.
      assert.deepStrictEqual(deck([inDeck(unit('Alt Cunningham'), 3), inDeck(unit('Alt Cunningham (Epic Rare)'), 2), ...filler(35)]),
        [{ code: 'copy_limit', name: 'Alt Cunningham', count: 5, limit: 3 }]);
      assert.deepStrictEqual([R.defaultFormat('cyberpunk'), R.defaultTargetSize('cyberpunk', 'Standard')], ['Standard', 53]);
      // The Epic and the base are still the same card for "any printing".
      assert.strictEqual(R.sameCard({ card_id: 'cyberpunk-1', name: 'Alt Cunningham' },
        { card_id: 'cyberpunk-2', name: 'Alt Cunningham (Secret Rare)' }, 'cyberpunk', true), true);
    }],
    ['Pokémon is always exact, whatever the deck says', () => {
      assert.strictEqual(R.sameCard({ card_id: 'p1', name: 'Pikachu' }, { card_id: 'p2', name: 'Pikachu' }, 'pokemon', true), false);
      assert.deepStrictEqual([R.supportsAnyPrinting('pokemon'), R.defaultAnyPrinting('pokemon')], [false, false]);
      assert.deepStrictEqual([R.defaultAnyPrinting('mtg'), R.defaultAnyPrinting('lorcana')], [true, true]);
    }],

    // --- Sideboards (#200): how big is the game registry's, read by sideboardRule ---
    ['the registry gives each format its sideboard', () => {
      const rule = (game, format) => R.sideboardRule(GAMES.find(g => g.value === game).deck.sideboard, R.rulesFor(game, format).format);
      assert.deepStrictEqual(rule('mtg', 'Modern'), { max: 15, companionOnly: false });
      assert.deepStrictEqual(rule('mtg', 'Commander / EDH'), { max: 1, companionOnly: true });
      assert.deepStrictEqual(rule('mtg', 'EDH'), { max: 1, companionOnly: true }, 'an old spelling of the format');
      assert.deepStrictEqual(rule('mtg', 'Brawl'), { max: 1, companionOnly: true });
      assert.deepStrictEqual(rule('mtg', 'Kitchen Table'), { max: 15, companionOnly: false }, 'an unknown format: the game\'s');
      assert.deepStrictEqual(rule('yugioh', 'Advanced'), { max: 15, companionOnly: false });
      assert.deepStrictEqual(rule('swu', 'Premier'), { max: 10, companionOnly: false });
      assert.deepStrictEqual(rule('swu', 'Twin Suns'), { max: 0, companionOnly: false });
      assert.deepStrictEqual(rule('riftbound', 'Constructed'), { max: 10, companionOnly: false });
      assert.deepStrictEqual(rule('riftbound', 'Casual'), { max: null, companionOnly: false });
      for (const game of ['pokemon', 'lorcana', 'onepiece', 'digimon', 'fab', 'gundam']) assert.strictEqual(rule(game, ''), null, game);
      assert.deepStrictEqual([R.offersSideboard(rule('mtg', 'Modern')), R.offersSideboard(rule('swu', 'Twin Suns')), R.offersSideboard(null)], [true, false, false]);
    }],
    ['every format the registry names a sideboard for is one the rules know', () => {
      for (const g of GAMES) {
        for (const format of Object.keys((g.deck.sideboard && g.deck.sideboard.formats) || {})) {
          assert.ok(R.formatNames(g.value).includes(format), `${g.value}: ${format}`);
        }
      }
    }],
    ['the sideboard never counts toward the deck\'s size', () => {
      const deck = [...sixtyBolts, side(COUNTERSPELL, 4), side(ELVES, 4)];
      assert.deepStrictEqual(codes(R.deckWarnings({ game: 'mtg', format: 'Modern', cards: deck, sideboard: { max: 15 } })), []);
      assert.deepStrictEqual(codes(warn('Commander / EDH', [...commanderDeck(KRENKO, [], MOUNTAIN), side(BOLT, 1)])), [],
        'a 100-card Commander deck is 100 with a card outside it');
    }],
    ['copies count the deck and its sideboard together', () => {
      const w = warn('Modern', [...sixtyBolts.slice(1), inDeck(BOLT, 3), inDeck(FOREST, 1), side(BOLT, 2)]);
      assert.deepStrictEqual(w, [{ code: 'copy_limit', name: 'Lightning Bolt', count: 5, limit: 4 }]);
      assert.deepStrictEqual(codes(warn('Modern', [...sixtyBolts, side(FOREST, 15)])), [], 'basics stay unlimited in a sideboard');
    }],
    ['a sideboard over the format\'s size is a warning; at it, none', () => {
      const sb = { max: 15, companionOnly: false };
      const fifteen = Array.from({ length: 5 }, (_, i) => side(mtg(`Side ${i}`, 'Instant'), 3));
      assert.deepStrictEqual(codes(R.deckWarnings({ game: 'mtg', format: 'Modern', cards: [...sixtyBolts, ...fifteen], sideboard: sb })), []);
      assert.deepStrictEqual(R.deckWarnings({ game: 'mtg', format: 'Modern', cards: [...sixtyBolts, ...fifteen, side(FOREST, 1)], sideboard: sb }),
        [{ code: 'sideboard_size', max: 15, count: 16 }]);
      assert.deepStrictEqual(R.deckWarnings({ game: 'swu', format: 'Twin Suns', cards: [side({ name: 'X', game: 'swu', supertype: 'Unit' }, 2)], sideboard: { max: 0 } })
        .filter(x => x.code.startsWith('sideboard')), [{ code: 'sideboard_size', max: 0, count: 2 }]);
      assert.deepStrictEqual(codes(R.deckWarnings({ game: 'mtg', format: 'Modern', cards: [...sixtyBolts, side(FOREST, 40)] })), [],
        'a format with no known sideboard says nothing about one');
    }],
    ['Commander keeps a companion outside the deck, and nothing else', () => {
      const LURRUS = mtg('Lurrus of the Dream-Den', 'Legendary Creature — Cat Nightmare', { identity: ['White', 'Black'],
        text: 'Companion — Each permanent card in your starting deck has mana value 2 or less. (If this card is your chosen companion, you may put it into your hand from outside the game for {3} as a sorcery.)\nLifelink' });
      const JEGANTHA = mtg('Jegantha, the Wellspring', 'Legendary Creature — Elemental Elk', { identity: ['Red'],
        text: 'Companion — No card in your starting deck has more than one of the same mana symbol in its mana cost.\n{T}: Add {W}{U}{B}{R}{G}.' });
      const sb = R.sideboardRule(GAMES.find(g => g.value === 'mtg').deck.sideboard, 'Commander / EDH');
      const edh = (extra) => R.deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [...commanderDeck(KRENKO, [], MOUNTAIN), ...extra], sideboard: sb });
      assert.strictEqual(R.isCompanion(LURRUS), true);
      assert.strictEqual(R.isCompanion(KRENKO), false);
      assert.deepStrictEqual(edh([side(JEGANTHA)]), [], 'one companion, in the colours');
      assert.deepStrictEqual(edh([side(BOLT)]), [{ code: 'sideboard_not_companion', names: ['Lightning Bolt'] }]);
      assert.deepStrictEqual(codes(edh([side(JEGANTHA), side(GOBLIN)])), ['sideboard_size', 'sideboard_not_companion']);
      assert.deepStrictEqual(edh([side(LURRUS)]), [{ code: 'color_identity', identity: ['R'], cards: [{ name: 'Lurrus of the Dream-Den', colors: ['W', 'B'] }] }],
        'a companion keeps to the commander\'s colours');
      assert.deepStrictEqual(edh([side({ ...JEGANTHA, oracle_text: null })]), [], 'a card whose text is not cached is not judged');
      const twice = R.deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [...commanderDeck(KRENKO, [inDeck(SOL_RING)], MOUNTAIN), side(SOL_RING)] });
      assert.deepStrictEqual(twice.filter(x => x.code === 'copy_limit'), [{ code: 'copy_limit', name: 'Sol Ring', count: 2, limit: 1 }],
        'singleton counts the card outside the deck too');
    }],
    ['a sideboard card never leads the deck', () => {
      const w = warn('Commander / EDH', [{ ...side(KRENKO), is_commander: 1 }, inDeck(MOUNTAIN, 99)]);
      assert.ok(codes(w).includes('commander_missing'));
    }],
    ['Riftbound: the sideboard counts toward the copy limit, not the Main Deck', () => {
      const rb = (name, supertype, extra = {}) => ({ id: `riftbound-${name}`, name, supertype, subtypes: [], game: 'riftbound', ...extra });
      const unit = rb('Jinx - Rebel', 'Unit');
      const base = [inDeck(rb('Jinx - Loose Cannon', 'Legend', { subtypes: ['Champion'] })), inDeck(unit, 2)];
      const w = R.deckWarnings({ game: 'riftbound', format: 'Constructed', cards: [...base, side(unit, 2)] });
      assert.deepStrictEqual(w.filter(x => x.code === 'rb_tooManyCopies'), [{ code: 'rb_tooManyCopies', name: 'Jinx - Rebel', count: 4, max: 3 }]);
      assert.strictEqual(w.find(x => x.code === 'rb_mainDeckSize').count, 2, 'the Main Deck is the main deck\'s cards');
    }],

    // --- Marvel Champions: `attributes` as backend/src/marvelcdbApi.js keeps them ---
    ['Marvel Champions: a hero, their own cards, one aspect and basic cards', () => {
      const own = [inDeck(SPIDEY), inDeck(ch('Web-Shooter', 'Upgrade', 'Hero', { ...SPIDER, deck_limit: 2 }), 2), inDeck(ch('Swinging Web Kick', 'Event', 'Hero', SPIDER), 13)];
      const deck = [...own, ...chCards('Justice', 15), ...chCards('Basic', 10)];
      assert.deepStrictEqual(champions(deck), [], 'the hero card is not one of the 40');
      assert.deepStrictEqual(champions([...deck, inDeck(ch('Suit', 'Upgrade', 'Hero', { ...SPIDER, permanent: true })), inDeck(ch('Medal', 'Upgrade', 'Campaign'))]), [],
        'nor is what starts in play, or what a campaign gives');
      assert.deepStrictEqual(champions(deck.slice(0, -1)), [{ code: 'size_min', min: 40, actual: 39 }]);
      assert.deepStrictEqual(champions([...deck, ...chCards('Basic', 11, 'More')]), [{ code: 'size_max', max: 50, actual: 51 }]);
      assert.deepStrictEqual(champions([...own.slice(0, 2), ...chCards('Justice', 38)]), [{ code: 'ch_ownCards', hero: 'Spider-Man', count: 2, all: 15 }]);
      assert.deepStrictEqual(champions([...deck, inDeck(ch('Shuri', 'Ally', 'Hero', { set_code: 'black_panther', set_type: 'hero' }))]),
        [{ code: 'ch_otherHero', hero: 'Spider-Man', names: ['Shuri'] }]);
      assert.deepStrictEqual(champions([...deck, inDeck(ch('Rhino (I)', 'Villain', 'Encounter'))]), [{ code: 'ch_encounter', names: ['Rhino (I)'] }]);
      assert.deepStrictEqual(champions([...deck, inDeck(ch('Tackle', 'Event', 'Aggression'))]),
        [{ code: 'ch_aspects', hero: 'Spider-Man', count: 1, aspects: ['Justice', 'Aggression'] }]);
      assert.deepStrictEqual(champions(deck.slice(1)), [{ code: 'ch_heroes', count: 0 }], 'without a hero nothing more is said');
      assert.deepStrictEqual(champions([...deck, inDeck(ch('Hulk (Bruce Banner)', 'Hero', 'Hero', { set_code: 'hulk', set_type: 'hero' }))]), [{ code: 'ch_heroes', count: 2 }]);
      assert.deepStrictEqual(champions([...deck, inDeck({ ...SPIDEY, id: 'b', oracle_id: 'b', name: 'Spider-Man (Armored)' })]), [], 'one hero may have several cards');
    }],
    ['Marvel Champions: a card says itself how many a deck may hold', () => {
      const rules = R.rulesFor('champions', 'Standard');
      const fury = ch('Nick Fury', 'Ally', 'Basic', { deck_limit: 1 });
      assert.deepStrictEqual([SPIDEY, fury, ch('Energy', 'Resource', 'Basic', { deck_limit: 1 }), ch('Tackle', 'Event', 'Aggression', { deck_limit: 3 }), ch('?', 'Event', 'Basic', {})]
        .map(c => R.copyLimit(c, rules)), [1, 1, 1, 3, 3]);
      const again = { ...fury, id: 'champions-nick-2' };
      assert.strictEqual(R.copyKey(again, 'champions'), R.copyKey(fury, 'champions'), 'a card printed again is the same card');
      assert.ok(R.sameCard(fury, again, 'champions', true));
      assert.deepStrictEqual([R.defaultAnyPrinting('champions'), R.defaultTargetSize('champions', 'Standard')], [true, 41]);
    }],
    ['Marvel Champions: heroes with a rule of their own', () => {
      const hero = (name, facts) => [inDeck(ch(name, 'Hero', 'Hero', { set_code: name, set_type: 'hero', own_cards: 15, ...facts })),
        inDeck(ch(`${name} card`, 'Event', 'Hero', { set_code: name, set_type: 'hero', deck_limit: 15 }), 15)];
      const event = (aspect, n, trait = 'Attack') => inDeck(ch(`${aspect} ${trait}`, 'Event', aspect, { deck_limit: 9 }, [trait]), n);
      const gamora = hero('Gamora', { options: [{ limit: 6, trait: ['attack', 'thwart'], type: ['event'] }] });
      assert.deepStrictEqual(champions([...gamora, ...chCards('Justice', 19), event('Aggression', 6)]), []);
      assert.deepStrictEqual(champions([...gamora, ...chCards('Justice', 18), event('Aggression', 7)]), [{ code: 'ch_extraCards', hero: 'Gamora', count: 7, max: 6 }]);
      assert.deepStrictEqual(champions([...gamora, ...chCards('Justice', 19), event('Aggression', 6, 'Defense')]).map(w => w.code), ['ch_aspects']);
      const woman = hero('Spider-Woman', { requirements: [{ aspects: 2 }] });
      assert.deepStrictEqual(champions([...woman, ...chCards('Justice', 12), ...chCards('Aggression', 12), ...chCards('Basic', 1)]), []);
      assert.deepStrictEqual(champions([...woman, ...chCards('Justice', 13), ...chCards('Aggression', 12)]),
        [{ code: 'ch_equalAspects', hero: 'Spider-Woman', count: 2, aspects: ['Justice ×13', 'Aggression ×12'] }]);
      const hill = hero('Maria Hill', { options: [{ name_limit: 3, trait: ['S.H.I.E.L.D.'], type: ['support'], use_deck_limit: true }] });
      const support = (n) => Array.from({ length: n }, (_, i) => inDeck(ch(`Base ${i}`, 'Support', 'Aggression', {}, ['S.H.I.E.L.D.']), 3));
      assert.deepStrictEqual(champions([...hill, ...chCards('Justice', 16), ...support(3)]), []);
      assert.deepStrictEqual(champions([...hill, ...chCards('Justice', 13), ...support(4)]), [{ code: 'ch_extraNames', hero: 'Maria Hill', count: 4, max: 3 }]);
      const warlock = hero('Adam Warlock', { requirements: [{ aspects: 4, limit: 1 }] });
      const six = (aspect, extra = 0) => Array.from({ length: 6 - extra }, (_, i) => inDeck(ch(`${aspect} ${i}`, 'Event', aspect), i < extra ? 2 : 1));
      const rest = [...six('Aggression'), ...six('Leadership'), ...six('Protection'), ...chCards('Basic', 1)];
      assert.deepStrictEqual(champions([...warlock, ...six('Justice'), ...rest]), []);
      assert.deepStrictEqual(champions([...warlock, ...six('Justice', 1), ...rest]), [{ code: 'copy_limit', name: 'Justice 0', count: 2, limit: 1 }]);
    }],
    ['a list may call a card by less than its whole name', () => {
      assert.strictEqual(R.LIST_NAMES.champions('Black Cat (Felicia Hardy)'), R.LIST_NAMES.champions('Black Cat (Core Set)'));
      assert.strictEqual(R.LIST_NAMES.champions('Rhino (I)'), 'rhino');
      assert.strictEqual(R.LIST_NAMES.riftbound('Vex - Gloomist (Alternate Art)'), R.LIST_NAMES.riftbound('Vex, Gloomist'));
    }],
  ];

  for (const [name, check] of cases) {
    try {
      check();
    } catch (err) {
      console.error(`Rule case failed: ${name}`);
      throw err;
    }
  }
  assert.ok(cases.length >= 30, 'the rule table should cover at least 30 cases');
  console.log(`  ${cases.length} deck rule cases passed`);
}

// --- Server-side enforcement, against real SQLite ---------------------------

async function cacheCard(card) {
  await db.run(
    `INSERT INTO card_cache (id, name, supertype, subtypes, game, color_identity, oracle_id, oracle_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [card.id, card.name, card.supertype, JSON.stringify(card.subtypes), card.game, JSON.stringify(card.color_identity || []), card.oracle_id || null, card.oracle_text ?? null]
  );
}
async function own(userId, cardId, copies) {
  for (let i = 0; i < copies; i++) {
    await db.run(`INSERT INTO collection (card_id, quantity, game, user_id) VALUES (?, 1, 'mtg', ?)`, [cardId, userId]);
  }
}
async function deck(userId, format, anyPrinting = 0) {
  return (await db.run(`INSERT INTO decks (name, game, format, any_printing, user_id) VALUES (?, 'mtg', ?, ?, ?)`, [format, format, anyPrinting, userId])).lastID;
}
const put = (deckId, cardId, quantity, board = 'main') => db.run(
  `INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, ?, ?, ?)
   ON CONFLICT(deck_id, card_id, board) DO UPDATE SET quantity = excluded.quantity`,
  [deckId, cardId, board, quantity]
);

async function testEnforcement() {
  await db.initDb();
  const userId = (await db.get(`SELECT id FROM users WHERE username = 'admin'`)).id;
  const ringC21 = { ...SOL_RING, id: 'mtg-sol-ring-c21' };
  for (const card of [SOL_RING, ringC21, FOREST, BREEDING_POOL]) await cacheCard(card);
  await own(userId, SOL_RING.id, 4);
  await own(userId, ringC21.id, 1);
  await own(userId, FOREST.id, 40);
  await own(userId, BREEDING_POOL.id, 4);

  const edh = await deck(userId, 'Commander / EDH');
  const check = (deckId, cardId, newQty) => validateDeckAddition({ deckId, userId, cardId, newQty });

  assert.strictEqual((await check(edh, SOL_RING.id, 1)).ok, true, 'one Sol Ring in Commander');
  await put(edh, SOL_RING.id, 1);
  const second = await check(edh, SOL_RING.id, 2);
  assert.strictEqual(second.ok, false, 'a second Sol Ring is refused in Commander');
  assert.match(second.error, /up to 1 copy of Sol Ring/);
  assert.strictEqual((await check(edh, ringC21.id, 1)).ok, false, 'another printing of it counts by name');
  assert.strictEqual((await check(edh, FOREST.id, 40)).ok, true, 'forty Forests in Commander');
  assert.strictEqual((await check(edh, BREEDING_POOL.id, 2)).ok, false, 'Breeding Pool is no basic: singleton');

  const modern = await deck(userId, 'Modern');
  assert.strictEqual((await check(modern, BREEDING_POOL.id, 4)).ok, true, 'four Breeding Pools in Modern');
  await put(modern, SOL_RING.id, 4);
  assert.strictEqual((await check(modern, ringC21.id, 1)).ok, false, 'a fifth Sol Ring across printings is refused');

  // A Commander deck built under the old four-copy rule can still be cut down.
  await put(edh, SOL_RING.id, 4);
  assert.strictEqual((await check(edh, SOL_RING.id, 3)).ok, true, 'lowering an over-limit count always passes');
  assert.strictEqual((await check(edh, SOL_RING.id, 5)).ok, false, 'raising it does not');

  // Ownership: one C21 Sol Ring owned. An exact deck may not list two of them; a
  // deck accepting any printing counts the other four.
  const exact = await deck(userId, 'Modern', 0);
  assert.strictEqual((await check(exact, ringC21.id, 2)).ok, false, 'exact printing: only one C21 owned');
  const anyDeck = await deck(userId, 'Modern', 1);
  assert.strictEqual((await check(anyDeck, ringC21.id, 4)).ok, true, 'any printing: five owned in all');
  await put(anyDeck, SOL_RING.id, 2);
  const over = await check(anyDeck, ringC21.id, 4);
  assert.strictEqual(over.ok, false, 'printings listed together share the copies owned');
  assert.match(over.error, /only own 5 copies/);

  // #200: the sideboard. Its copies come out of the same collection and count
  // toward the same copy limit as the deck's.
  const sideCheck = (deckId, cardId, newQty) => validateDeckAddition({ deckId, userId, cardId, newQty, board: 'side' });
  const burn = await deck(userId, 'Modern');
  await put(burn, BREEDING_POOL.id, 3);
  assert.strictEqual((await sideCheck(burn, BREEDING_POOL.id, 1)).ok, true, 'a fourth copy in the sideboard');
  const fifth = await sideCheck(burn, BREEDING_POOL.id, 2);
  assert.strictEqual(fifth.ok, false, 'four owned: three in the deck leave one for the sideboard');
  assert.match(fifth.error, /only own 4 copies/);
  await own(userId, BREEDING_POOL.id, 2);
  const limited = await sideCheck(burn, BREEDING_POOL.id, 2);
  assert.strictEqual(limited.ok, false, 'six owned, but the deck and sideboard share the limit of four');
  assert.match(limited.error, /up to 4 copies of Breeding Pool/);
  await put(burn, BREEDING_POOL.id, 1, 'side');
  assert.strictEqual((await check(burn, BREEDING_POOL.id, 4)).ok, false, 'the deck sees the sideboard\'s copy too');
  assert.strictEqual((await check(burn, BREEDING_POOL.id, 3)).ok, true, 'setting the same count is no addition');
  assert.strictEqual((await sideCheck(burn, BREEDING_POOL.id, 1)).ok, true, 'the sideboard row keeps its own count');
  assert.strictEqual((await sideCheck(burn, FOREST.id, 15)).ok, true, 'basics are unlimited in the sideboard too');
}

async function main() {
  try {
    await testRuleTable();
    await testEnforcement();
    console.log('deckrules.test.js passed');
  } finally {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
    }
  }
}

main().catch(err => { console.error(err); process.exit(1); });
