// Self-check for the deck builder's side of the deck rules: that the shared module
// (shared/deckRules.mjs) resolves from here, and that every warning it can raise
// reads as a real sentence in en.json — no raw codes, no unfilled {placeholders}.
// The rules themselves are tested case by case in backend/test/deckrules.test.js.
// Run: `node src/utils/deckRules.test.js`
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { deckWarnings, formatNames, rulesFor, ruleWarningText } from './deckRules.js';
import { translate } from './translate.js';

const en = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
const t = (key, vars) => translate(en, en, 'en', key, vars);

// The table the server enforces is the one the format pickers list.
assert.deepStrictEqual(formatNames('lorcana'), ['Core (Constructed)', 'Casual', 'Draft / Sealed']);
assert.strictEqual(formatNames('mtg')[0], 'Commander / EDH');

const words = (line) => line.split(/[^A-Za-z]+/).filter(Boolean);
const card = (name, line, extra = {}) => ({ id: name, name, quantity: 1, game: 'mtg', subtypes: words(line), color_identity: [], oracle_text: 'x', ...extra });

// A deck that breaks every Commander rule at once.
const warnings = deckWarnings({
  game: 'mtg',
  format: 'Commander / EDH',
  cards: [
    card('Krenko, Mob Boss', 'Legendary Creature — Goblin', { is_commander: 1, color_identity: ['Red'] }),
    card("Gishath, Sun's Avatar", 'Legendary Creature — Dinosaur', { is_commander: 1, color_identity: ['Red'] }),
    card('Goblin Guide', 'Creature — Goblin', { is_commander: 1, color_identity: ['Red'] }),
    card('Sol Ring', 'Artifact', { quantity: 2 }),
    card('Llanowar Elves', 'Creature — Elf', { color_identity: ['Green'] }),
  ],
});
const codes = warnings.map(w => w.code);
for (const code of ['size_exact', 'copy_limit', 'commander_too_many', 'commander_not_legal', 'color_identity']) {
  assert.ok(codes.includes(code), `expected a ${code} warning, got ${codes}`);
}
// A pair of arbitrary legends, and a deck with no commander at all.
const pair = deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [
  card('Krenko, Mob Boss', 'Legendary Creature — Goblin', { is_commander: 1 }),
  card("Gishath, Sun's Avatar", 'Legendary Creature — Dinosaur', { is_commander: 1 }),
] });
assert.ok(pair.some(w => w.code === 'commander_pair'));
const none = deckWarnings({ game: 'mtg', format: 'Modern', cards: [card('Lightning Bolt', 'Instant', { quantity: 61 })] });
const missing = deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [card('Forest', 'Basic Land — Forest', { quantity: 100 })] });

// The sideboard's rules come from the game registry: 15 in Modern, a companion
// alone in Commander, none in Star Wars: Unlimited's Twin Suns, none known for
// Pokémon.
assert.deepStrictEqual(rulesFor('mtg', 'Modern').sideboard, { max: 15, companionOnly: false });
assert.deepStrictEqual(rulesFor('mtg', 'Commander / EDH').sideboard, { max: 1, companionOnly: true });
assert.deepStrictEqual(rulesFor('mtg', 'commander').sideboard, { max: 1, companionOnly: true }, 'an old free-text format name');
assert.deepStrictEqual(rulesFor('swu', 'Twin Suns').sideboard, { max: 0, companionOnly: false });
assert.strictEqual(rulesFor('pokemon', 'Standard').sideboard, null);
const side = (name, line, extra = {}) => card(name, line, { board: 'side', ...extra });
const overSide = deckWarnings({ game: 'mtg', format: 'Modern', cards: [
  card('Mountain', 'Basic Land — Mountain', { quantity: 60 }),
  side('Island', 'Basic Land — Island', { quantity: 16 }),
] });
assert.deepStrictEqual(overSide.map(w => w.code), ['sideboard_size']);
const edhSide = deckWarnings({ game: 'mtg', format: 'Commander / EDH', cards: [
  card('Krenko, Mob Boss', 'Legendary Creature — Goblin', { is_commander: 1, color_identity: ['Red'] }),
  card('Mountain', 'Basic Land — Mountain', { quantity: 99 }),
  side('Lurrus of the Dream-Den', 'Legendary Creature — Cat Nightmare', { oracle_text: 'Companion — Each permanent card in your starting deck has mana value 2 or less.' }),
  side('Pyroblast', 'Instant', { color_identity: ['Red'] }),
] });
assert.deepStrictEqual(edhSide.map(w => w.code), ['sideboard_size', 'sideboard_not_companion']);
const twinSuns = deckWarnings({ game: 'swu', format: 'Twin Suns', cards: [side('Han Solo', 'Unit', { game: 'swu' })] });

const format = rulesFor('mtg', 'Commander / EDH').format;
for (const warning of [...warnings, ...pair, ...none, ...missing, ...overSide, ...edhSide, ...twinSuns]) {
  const text = ruleWarningText(t, warning, format);
  assert.ok(!text.startsWith('deck.') && text !== warning.code, `${warning.code} has no sentence: ${text}`);
  assert.ok(!/\{\w+\}/.test(text), `${warning.code} left a placeholder unfilled: ${text}`);
}

assert.strictEqual(
  ruleWarningText(t, { code: 'size_exact', expected: 100, actual: 7 }, 'Commander / EDH'),
  'Commander / EDH needs exactly 100 cards (has 7)'
);
// Colour identity names the cards and their colours, and the plural follows the count.
assert.strictEqual(
  ruleWarningText(t, { code: 'color_identity', identity: ['U', 'R'], cards: [{ name: 'Llanowar Elves', colors: ['G'] }] }),
  "1 card outside the commander's color identity (UR): Llanowar Elves (G)"
);
assert.strictEqual(
  ruleWarningText(t, overSide[0], 'Modern'),
  '16 cards in the sideboard. Modern allows up to 15.'
);
assert.strictEqual(
  ruleWarningText(t, edhSide[1], 'Commander / EDH'),
  "Pyroblast isn't a companion, so it can't be in a Commander / EDH sideboard"
);
assert.strictEqual(
  ruleWarningText(t, twinSuns.find(w => w.code === 'sideboard_size'), 'Twin Suns'),
  "Twin Suns decks can't have a sideboard. This one has 1 card in it."
);
// A long list is cut short rather than taking over the panel.
const many = Array.from({ length: 9 }, (_, i) => ({ name: `Card ${i}`, colors: ['G'] }));
assert.match(ruleWarningText(t, { code: 'color_identity', identity: [], cards: many }), /^9 cards .*\(colorless\).*Card 5 \(G\) \+3 more$/);

// Marvel Champions: what a deck has wrong, in words. Aspects, heroes and counts are named.
assert.deepStrictEqual(formatNames('champions'), ['Standard', 'Casual']);
const hero = (name, code, attributes = {}) => ({ id: name, name, quantity: 1, game: 'champions', supertype: 'Hero', types: ['Hero'], attributes: { set_type: 'hero', set_code: code, ...attributes } });
const ally = (name, aspect, quantity = 1, attributes = {}) => ({ id: name, name, quantity, game: 'champions', supertype: 'Ally', types: [aspect], attributes });
const spidey = hero('Spider-Man (Peter Parker)', 'spider_man', { own_cards: 15 });
const said = (cards) => deckWarnings({ game: 'champions', format: 'Standard', cards })
  .filter(w => w.code.startsWith('ch_')).map(w => ruleWarningText(t, w, 'Standard'));
assert.deepStrictEqual(said([]), ['Needs exactly one hero (has 0)']);
assert.deepStrictEqual(said([spidey, hero('Thor (Thor Odinson)', 'thor')]), ['Needs exactly one hero (has 2)']);
assert.deepStrictEqual(said([
  spidey, ally('Black Cat (Felicia Hardy)', 'Hero', 1, { set_type: 'hero', set_code: 'spider_man' }), ally('Lady Sif', 'Hero', 1, { set_type: 'hero', set_code: 'thor' }),
  ally('Daredevil', 'Justice', 2), ally('Hulk', 'Aggression'), ally('Shocker', 'Encounter'),
]), [
  "Encounter cards can't be in a deck: Shocker",
  'Needs all 15 Spider-Man cards (has 1)',
  'Cards of another hero: Lady Sif',
  'Spider-Man decks use 1 aspect (has Justice, Aggression)',
]);
// The rules few heroes have, each in the plural its number asks for.
const rule = (code, more) => ruleWarningText(t, { code, hero: 'Spider-Woman', ...more }, 'Standard');
assert.strictEqual(rule('ch_equalAspects', { count: 2, aspects: ['Justice ×3', 'Aggression ×1'] }), 'Spider-Woman needs the same number of cards from 2 aspects (has Justice ×3, Aggression ×1)');
assert.strictEqual(rule('ch_extraCards', { count: 7, max: 6 }), '7 cards from other aspects (limit 6)');
assert.strictEqual(rule('ch_extraNames', { count: 1, max: 0 }), '1 different card from other aspects (limit 0)');

console.log('deckRules self-check passed');
