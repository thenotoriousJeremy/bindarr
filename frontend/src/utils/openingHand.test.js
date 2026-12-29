// How each game starts, for "Draw a hand": the size of the hand, what is set aside, and which
// cards of the list are never shuffled in. The card types are the ones the games' data has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hasOpening, openingOf } from './openingHand.js';
import { GAMES, hasFeature } from './games.js';

const card = (name, supertype, extra = {}) => ({ id: name, name, supertype, quantity: 1, subtypes: [], board: 'main', ...extra });
const opening = (game, cards, format) => openingOf({ game, format, cards });
const names = ({ deck }) => deck.map(c => c.name);
const start = ({ hand, aside, smaller }) => [hand, aside.kind || null, aside.count, smaller];

test('each game deals its own hand and sets its own cards aside', () => {
  assert.deepEqual(start(opening('pokemon', [])), [7, 'prizes', 6, false]);
  assert.deepEqual(start(opening('mtg', [])), [7, null, 0, true]);
  assert.deepEqual(start(opening('lorcana', [])), [7, null, 0, false]);
  assert.deepEqual(start(opening('yugioh', [])), [5, null, 0, false]);
  assert.deepEqual(start(opening('digimon', [])), [5, 'security', 5, false]);
  assert.deepEqual(start(opening('swu', [])), [6, null, 0, false]);
  assert.deepEqual(start(opening('gundam', [])), [5, 'shields', 6, false]);
  assert.deepEqual(start(opening('cyberpunk', [])), [6, null, 0, false]);
});

test('every game with decks has an opening, but for Riftbound', () => {
  const decks = GAMES.map(g => g.value).filter(game => hasFeature(game, 'decks'));
  assert.ok(decks.length > 10, `${decks.length} games`);
  assert.deepEqual(decks.filter(game => !hasOpening(game)), ['riftbound']);
});

test('the leader says how many life cards a One Piece deck sets aside', () => {
  const luffy = card('Monkey.D.Luffy', 'Leader', { attributes: { Life: '5' } });
  const deck = opening('onepiece', [luffy, card('Nami', 'Character'), card('Gum-Gum Jet Pistol', 'Event')]);
  assert.deepEqual(start(deck), [5, 'life', 5, false]);
  assert.deepEqual(names(deck), ['Nami', 'Gum-Gum Jet Pistol']);
  assert.equal(opening('onepiece', [{ ...luffy, attributes: '{"Life":"4"}' }]).aside.count, 4, 'as the database keeps it');
  assert.equal(opening('onepiece', [card('Smoker', 'Leader', { attributes: {} }), card('Nami', 'Character')]).aside.count, 0, 'nobody says how many');
});

test('a hero says how many cards a Flesh and Blood player draws', () => {
  const hero = (attributes) => card('Dash', 'Hero', { attributes });
  assert.equal(opening('fab', [hero({ Intellect: '3', Life: '40' })]).hand, 3);
  assert.equal(opening('fab', [hero({ Intellect: '4 // 4' })]).hand, 4);
  assert.equal(opening('fab', [hero({ Intellect: '40', Life: '4' })]).hand, 4, 'a mistake in the data');
  assert.equal(opening('fab', [card('Zipper Hit', 'Action')]).hand, 4, 'without a hero, what most have');
});

test('what lies next to the deck is never in the hand', () => {
  assert.deepEqual(names(opening('yugioh', [
    card('Dark Magician', 'Normal Monster'), card('Relinquished', 'Ritual/Effect Monster'), card('Polymerization', 'Normal Spell'),
    card('Stardust Dragon', 'Synchro/Effect Monster'), card('Number 39', 'Effect Xyz Monster'), card('Blue-Eyes Ultimate Dragon', 'Fusion Monster'),
    card('Decode Talker', 'Link/Effect Monster'), card('Kuriboh Token', 'Token'), card('Destiny Draw', 'Skill'),
  ])), ['Dark Magician', 'Relinquished', 'Polymerization']);
  assert.deepEqual(names(opening('digimon', [card('Agumon', 'Digimon'), card('Koromon', 'Digi-Egg'), card('Tai Kamiya', 'Tamer'), card('Mega Flame', 'Digimon/Option')])),
    ['Agumon', 'Tai Kamiya', 'Mega Flame']);
  // An Evo is equipment that starts in the deck.
  assert.deepEqual(names(opening('fab', [
    card('Dash', 'Hero'), card('Teklo Plasma Pistol', 'Weapon'), card('Achilles Accelerator', 'Equipment'), card('Polly Cranka', 'Companion'),
    card('Evo Engine Room', 'Action;Equipment'), card('Evo Zip Line', 'Equipment;Instant'), card('Sink Below', 'Defense Reaction'), card('Heart of Fyendal', 'Resource'),
  ])), ['Evo Engine Room', 'Evo Zip Line', 'Sink Below', 'Heart of Fyendal']);
  assert.deepEqual(names(opening('swu', [card('Luke Skywalker', 'Leader'), card('Echo Base', 'Base'), card('Wing Leader', 'Unit'), card('Resilient', 'Upgrade')])),
    ['Wing Leader', 'Resilient']);
  assert.deepEqual(names(opening('gundam', [card('Gundam', 'Unit'), card('White Base', 'Base'), card('Resource', 'Resource'), card('EX Base', 'EX Base'), card('EX Resource', 'EX Resource')])),
    ['Gundam', 'White Base']);
});

test('a Marvel Champions hero starts with the hand of the alter-ego, beside the deck', () => {
  const thor = card('Thor (Odinson)', 'Hero', { types: ['Hero'], attributes: { set_type: 'hero', set_code: 'thor', hand_size: 5 } });
  const cards = [thor, card('Mjolnir', 'Upgrade', { types: ['Hero'], attributes: { set_type: 'hero', set_code: 'thor' } }),
    card('Bifrost', 'Support', { types: ['Hero'], attributes: { permanent: true } }), card('Energy', 'Resource', { types: ['Basic'], attributes: {} })];
  assert.equal(opening('champions', cards).hand, 5);
  assert.deepEqual(names(opening('champions', cards)), ['Mjolnir', 'Energy']);
  assert.equal(opening('champions', [{ ...thor, attributes: { set_type: 'hero' } }]).hand, 6, 'cached before the hand size was');
});

test('Magic leaves out the commander, tokens and the sideboard', () => {
  const cards = [card('Krenko', 'Creature', { is_commander: 1 }), card('Mountain', 'Land'), card('Goblin', 'Creature', { subtypes: ['Token', 'Creature'] }), card('Smash', 'Instant', { board: 'side' })];
  assert.deepEqual(names(opening('mtg', cards, 'Commander / EDH')), ['Mountain']);
  assert.deepEqual(names(opening('mtg', cards, 'Modern')), ['Krenko', 'Mountain'], 'a format without commanders shuffles them all');
});
