// The search box's shared module (shared/cardFind.mjs): how a typed line is read
// into words and filters, which card names the words mean, how a misspelled one is
// put right, and which letters are underlined.
//
// No network, no database. Run: `node test/cardfind.test.js`
const assert = require('assert');
const {
  fold, numberKey, compareNumbers, splitLine, without, parseLine, sameReading, createNameIndex, marks, isForeignScript,
} = require('../../shared/cardFind.mjs');

// ---------------------------------------------------------------- a small world

const set = (name, codes, ids = codes) => ({ name, key: fold(name), codes: codes.map(c => c.toLowerCase()), ids });
const named = (names) => names.map((name, i) => ({ id: i + 1, name, key: fold(name) }));
const kinds = (labels) => new Map(labels.map(l => [fold(l), { value: l, label: l }]));
const world = (names, { sets, kindNames, finishes, places = [], tags = [], rarities = [] }) => {
  const index = createNameIndex();
  for (const [name, count, ...others] of names) index.add(name, others, count);
  return {
    index,
    ctx: {
      isWord: index.isWord, isWholeWord: index.isWholeWord, isPhrase: index.isPhrase, isName: index.isName,
      sets, kinds: kinds(kindNames), finishes, places: named(places), tags: named(tags),
      rarities: new Map(rarities.map(r => [fold(r), [r]])),
      years: (y) => (y === '2023' ? ['sv03.5', 'sv03'] : []),
    },
  };
};

const POKEMON = world([
  ['Charizard', 60], ['Charizard ex', 26], ['Charmander', 50], ['Charmeleon', 40], ['Charcadet', 9], ['Dark Charizard', 4],
  ['Mega Charizard X ex', 5], ['Radiant Charizard', 1], ['Mew', 30], ['Mew ex', 12], ['Mewtwo', 40], ['Pikachu', 170], ['Pikachu ex', 20],
  ['Eevee', 60], ['Gengar', 25], ['Gengar VMAX', 4], ['Genesect V', 3], ['Fire Energy', 40], ['Type: Null', 6], ['Porygon2', 12],
  ['Porygon-Z', 10], ['Ho-Oh', 14], ['Ho-Oh ex', 5], ["Farfetch'd", 12], ["Lt. Surge's Raichu", 4], ['Nidoran ♀', 8], ['Nidoran ♂', 8],
  ['Flabébé', 9], ['Dragonite', 30], ['Dragon Energy', 2], ["Team Rocket's Meowth", 3], ['Rainbow Energy', 9], ["Holon's Magneton", 2],
  ['Bulbasaur', 40, 'フシギダネ'], ['Gardevoir ☆', 1], ['Mysterious Fossil', 6],
], {
  sets: [
    set('151', ['MEW', 'sv03.5'], ['sv03.5']), set('Base Set', ['BS', 'base1'], ['base1']), set('Base Set 2', ['B2', 'base4'], ['base4']),
    set('Surging Sparks', ['SSP', 'sv08'], ['sv08']), set('Prismatic Evolutions', ['PRE', 'sv08.5'], ['sv08.5']), set('Evolving Skies', ['EVS', 'swsh7'], ['swsh7']),
    set('Obsidian Flames', ['OBF', 'sv03'], ['sv03']), set('Fossil', ['FO', 'base3'], ['base3']), set('Team Rocket', ['TR', 'base5'], ['base5']),
    set('Sword & Shield', ['SSH', 'swsh1'], ['swsh1']), set('FireRed & LeafGreen', ['RG', 'ex6'], ['ex6']),
    set('Lost Origin', ['LOR', 'swsh11'], ['swsh11']), set('Lost Origin Trainer Gallery', ['LOR:TG', 'LORTG', 'swsh11tg'], ['swsh11tg']),
  ],
  kindNames: ['Fire', 'Water', 'Psychic', 'Dragon', 'Colorless'],
  finishes: ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo'],
  places: ['Kanto binder', 'Trade binder', 'Bulk box', 'Box 3'],
  tags: ['Grail', 'Send to PSA'],
  rarities: ['Rare', 'Double rare', 'Special illustration rare', 'Common', 'Promo'],
});

const MAGIC = world([
  ['Lightning Bolt', 58], ['Lightning Greaves', 50], ['Lightning Helix', 17], ['Lightning Strike', 12], ['Sol Ring', 130], ['Counterspell', 60],
  ['Koma, Cosmos Serpent', 4], ['High-Society Hunter', 2], ['Circle of Protection: Red', 20], ['Fire // Ice', 6], ['Foil', 5], ['Thundermaw Hellkite', 4],
  ['Neoform', 2], ['Red Elemental Blast', 10], ['Masters Call', 1], ['1996 World Champion', 1], ['Jace, the Mind Sculptor', 12], ['Fight or Flight', 1],
], {
  sets: [
    set('Magic 2010', ['M10'], ['m10']), set('Double Masters', ['2XM'], ['2xm']), set('Modern Masters', ['MMA'], ['mma']),
    set('Kamigawa: Neon Dynasty', ['NEO'], ['neo']), set('Bloomburrow', ['BLB'], ['blb']),
  ],
  kindNames: ['White', 'Blue', 'Black', 'Red', 'Green', 'Colorless'],
  finishes: ['Normal', 'Holofoil', 'Etched'],
  tags: ['Commander staples'],
  rarities: ['Common', 'Uncommon', 'Rare', 'Mythic'],
});

const ONEPIECE = world([
  ['Monkey.D.Luffy', 60], ['Roronoa Zoro', 40], ['Nami', 40],
], {
  sets: [set('Romance Dawn', ['OP01', 'OP-01'], ['onepiece-op01']), set('Paramount War', ['OP02'], ['onepiece-op02'])],
  kindNames: ['Red', 'Green', 'Blue'], finishes: ['Normal', 'Holofoil'], rarities: ['Leader', 'Super Rare'],
});

const GALAXY = world([['R2-D2', 6], ['BB-8', 3], ['Luke Skywalker', 9]], {
  sets: [set('Spark of Rebellion', ['SOR'], ['swu-sor'])], kindNames: ['Heroism'], finishes: ['Normal', 'Holofoil'],
});

// A reading in one line: [filter value] ... then the words, then what went wrong.
const show = (c) => {
  const v = c.k === 'over' || c.k === 'under' ? c.v + (c.equal ? '=' : '') : c.k === 'no' ? c.v + (c.of ? ` of ${c.of}` : '') + (c.inSet ? ` or ${c.inSet.v} in ${c.inSet.ids}` : '') : c.val;
  return `[${c.k}${v === '' ? '' : ` ${v}`}${c.many ? ` x${c.many}` : ''}]`;
};
const read = (w, line, options) => {
  const p = parseLine(line, w.ctx, options);
  return [...p.chips.map(show), ...p.words, ...p.bad.map(b => `!${b.code}(${b.text})`)].join(' ');
};
const reads = (w, table, options) => {
  for (const [line, expected] of table) assert.strictEqual(read(w, line, options), expected, `"${line}"`);
};

// ---------------------------------------------------------------- folding

assert.strictEqual(fold("Lt. Surge's Raichu"), 'lt surges raichu');
assert.strictEqual(fold('Flabébé'), 'flabebe');
assert.strictEqual(fold('Nidoran♀'), 'nidoran female');
assert.strictEqual(fold('Gardevoir ☆'), 'gardevoir star');
assert.strictEqual(fold('Monkey.D.Luffy'), 'monkey d luffy');
assert.strictEqual(fold('sv03.5'), 'sv03.5');
assert.strictEqual(fold('Æther Vial'), 'aether vial');
assert.strictEqual(fold('Sword & Shield'), 'sword shield');
assert.strictEqual(fold('ふしぎだね'), fold('フシギダネ'), 'hiragana finds the katakana a card is printed with');
assert.strictEqual(fold('ガブリアス'), 'ガブリアス', 'voicing marks survive');
assert.strictEqual(fold(null), '');
assert.ok(isForeignScript('リザードン') && !isForeignScript('Flabébé'));

for (const [a, b] of [['006', '6'], ['#6', '6'], ['6/102', '6'], ['TG01', 'TG1'], ['OP01-001', 'op1-1'], ['000', '0']]) assert.strictEqual(numberKey(a), numberKey(b), a);
assert.notStrictEqual(numberKey('60'), numberKey('6'));
assert.deepStrictEqual(['TG1', '143a', '10', '2', '143'].sort(compareNumbers), ['2', '10', '143', '143a', 'TG1']);
assert.deepStrictEqual(['OP02-001', 'OP01-010', 'OP01-002'].sort(compareNumbers), ['OP01-002', 'OP01-010', 'OP02-001']);

assert.deepStrictEqual(splitLine('a  "b c" set:"d e" “f g”'), ['a', '"b c"', 'set:"d e"', '"f g"']);
assert.deepStrictEqual(splitLine('set:"time spi'), ['set:"time spi'], 'a quote still being typed');

// ---------------------------------------------------------------- reading a line

reads(POKEMON, [
  ['', ''],
  ['char', 'char'],
  ['charizard 151 holo', '[set 151] [fin Holofoil] charizard'],
  ['holo 151 charizard', '[fin Holofoil] [set 151] charizard'],
  ['mew 151', '[set 151] mew'],
  ['151', '[set 151]'],
  ['151 151', '[set 151] [no 151]'],
  ['mew #151', '[no 151] mew'],
  ['006', '[no 6]'],
  ['charizard ex 199/165', '[no 199 of 165] charizard ex'],
  ['tg12/tg30', '[no tg12]'],
  ['swsh7-215', '[no swsh7-215 or 215 in swsh7]'],
  ['porygon2', 'porygon2'],
  ['pikachu surging', '[set Surging Sparks] pikachu'],
  // What is printed in the corner of a card.
  ['obf 125', '[set Obsidian Flames] [no 125]'],
  ['charizard ex OBF 125', '[set Obsidian Flames] [no 125] charizard ex'],
  ['obf', '[set Obsidian Flames]'],
  ['ssp 57/191', '[set Surging Sparks] [no 57 of 191]'],
  ['mew 4', '[no 4] mew'],
  ['lor 5', '[set Lost Origin] [no 5]'],
  ['lor tg05', '[set Lost Origin Trainer Gallery] [no tg5]'],
  ['pikachu lor tg05/tg30', '[set Lost Origin Trainer Gallery] [no tg5] pikachu'],
  ['surging sparks', '[set Surging Sparks]'],
  ['sword & shield', '[set Sword & Shield]'],
  ['eevee pre', '[set Prismatic Evolutions] eevee'],
  ['base set', '[set Base Set]'],
  ['base set 2', '[set Base Set 2]'],
  ['base', '[set Base x2]'],
  ['set base set 4', '[set Base Set] [no 4]'],
  ['fossil', 'fossil'],
  ['team rocket', 'team rocket'],
  ['over $20', '[over 20]'],
  ['fire over 20', '[over 20] fire'],
  ['water under $2.50', '[kind Water] [under 2.5]'],
  ['gengar more than 5', '[over 5] gengar'],
  ['price > 20', '[over 20]'],
  ['>=20 mew', '[over 20=] mew'],
  ['price:5', '[over 5=] [under 5=]'],
  ['charizard over $20 missing', '[over 20] [st missing] charizard'],
  ['in kanto binder lp', '[loc Kanto binder] [cond Lightly Played]'],
  ['holo cards in the kanto binder', '[fin Holofoil] [loc Kanto binder]'],
  ['mew box 3', '[loc Box 3] mew'],
  ['in binder', '[loc Binder x2]'],
  ['for trade', '[st trade]'],
  ['duplicates under $1', '[st dupes] [under 1]'],
  ['grail', '[tag Grail]'],
  ['send to psa', '[tag Send to PSA]'],
  ['psa 10 charizard', '[grade PSA 10] charizard'],
  ['bgs 9.5', '[grade BGS 9.5]'],
  ['ags 8.5 mew', '[grade AGS 8.5] mew'],
  ['graded mew', '[grade] mew'],
  ['pikachu japanese', '[lang Japanese] pikachu'],
  ['special illustration rare', '[rar Special illustration rare]'],
  ['pikachu promo', '[fin Promo] pikachu'],
  ['1st edition', '[fin 1st Edition]'],
  ['near mint reverse holo eevee', '[cond Near Mint] [fin Reverse Holofoil] eevee'],
  ['set:151 holo', '[set 151] [fin Holofoil]'],
  ['set: 151', '[set 151]'],
  ['set:"base set" char', '[set Base Set] char'],
  ['set:mew', '[set 151]'],
  ['is:trade eevee', '[st trade] eevee'],
  ['lang:ja', '[lang Japanese]'],
  ['year:2023', '[year 2023]'],
  ['cond:nm box:kanto', '[cond Near Mint] [loc Kanto binder]'],
  ['qty>=4 added<30d', '[syntax qty>=4] [syntax added<30d]'],
  ['-tag:grail', '[syntax -tag:grail]'],
  ['type:null', 'type null'],
  ['Type: Null', 'type null'],
  ['type:fire', '[kind Fire]'],
  ['ho-oh', 'ho oh'],
  ["lt surge's", 'lt surges'],
  ['フシギダネ', 'フシギダネ'],
  // Filters that cannot be read, and the rest of the line still counts.
  ['price>abc gengar', 'gengar !invalidPrice(price>abc)'],
  ['cond:shiny mew', 'mew !invalidCondition(cond:shiny)'],
  ['set:nowhere', '!noSet(set:nowhere)'],
  ['box:attic tag:x', '!noPlace(box:attic) !noTag(tag:x)'],
  ['finish:etched', '!invalidFinish(finish:etched)'],
  // Still being typed.
  ['charizard f', 'charizard f'],
  ['pikachu in', 'pikachu'],
  ['over', ''],
  ['charizard under', 'charizard'],
]);

// The second reading, for a line no name answers: filters before names.
reads(POKEMON, [
  ['fire holo', '[kind Fire] [fin Holofoil]'],
  ['mew pikachu', '[set 151] pikachu'],
  ['kanto holo', '[loc Kanto binder] [fin Holofoil]'],
  ['2023 charizard', '[year 2023] charizard'],
], { filters: true });
// The third: a bare number is never a set.
reads(POKEMON, [['mew 151', '[no 151] mew'], ['set:151', '[set 151]']], { setNumbers: false });

reads(MAGIC, [
  ['bolt m10', '[set Magic 2010] bolt'],
  ['m10-146', '[no m10-146 or 146 in m10]'],
  ['bolt 2xm', '[set Double Masters] bolt'],
  ['counterspell under $3', '[under 3] counterspell'],
  ['sol ring wanted', '[st want] sol ring'],
  ['commander staples', '[tag Commander staples]'],
  ['bolt foil', 'bolt foil'],
  ['bolt etched', '[fin Etched] bolt'],
  ['neo 123', '[no 123] neo'],
  ['high-society', 'high society'],
  ['fire // ice', 'fire ice'],
  ['Circle of Protection: Red', 'circle of protection red'],
  ['1996 world', '1996 world'],
  ['!"Lightning Bolt"', '[syntax !"Lightning Bolt"]'],
  ['t:instant c:r cmc=1', '[syntax t:instant] [syntax c:r] [syntax cmc=1]'],
  ['(t:goblin or t:elf) c:r', '[syntax (t:goblin or t:elf) c:r]'],
  ['fight or flight', 'fight or flight'],
  ['mythic', '[rar Mythic]'],
]);
reads(MAGIC, [['bolt foil', '[fin Holofoil] bolt'], ['neo 123', '[set Kamigawa: Neon Dynasty] [no 123]'], ['red foil', '[kind Red] [fin Holofoil]']], { filters: true });

reads(ONEPIECE, [
  ['OP01-001', '[no op1-1 or 1 in onepiece-op01]'],
  ['luffy op02', '[set Paramount War] luffy'],
  ['monkey.d.luffy', 'monkey d luffy'],
  ['super rare nami', '[rar Super Rare] nami'],
]);
reads(GALAXY, [['r2-d2', 'r2 d2'], ['bb-8', 'bb 8'], ['sor 12', '[set Spark of Rebellion] [no 12]']]);

// A number that is a set, alone in the box, is both.
assert.strictEqual(parseLine('151', POKEMON.ctx).both.name, '151');
assert.strictEqual(parseLine('mew 151', POKEMON.ctx).both, null);

// A type typed whole is that type, not the start of a set's name; more of the name is
// the set again.
reads(POKEMON, [['151 fire', '[set 151] [kind Fire]'], ['firered', '[set FireRed & LeafGreen]'], ['slabs', '[grade]'], ['graded gengar', '[grade] gengar']], { filters: true });

// Other ways to read a line are offered as lines of their own.
const also = (w, line) => parseLine(line, w.ctx).also.map(a => `${a.k}: ${a.text}`);
assert.deepStrictEqual(also(POKEMON, 'team rocket'), ['set: set:"team rocket"']);
assert.deepStrictEqual(also(POKEMON, 'fossil holo'), ['set: set:fossil holo']);
assert.deepStrictEqual(also(POKEMON, 'fire over $20'), ['kind: type:fire over $20']);
assert.deepStrictEqual(also(POKEMON, 'mew 151'), ['no: mew #151']);
assert.deepStrictEqual(also(POKEMON, 'mew 4'), ['set: set:mew 4'], 'MEW 4 is what a card of 151 says');
assert.deepStrictEqual(also(POKEMON, 'mew'), []);
assert.deepStrictEqual(also(MAGIC, 'bolt foil'), ['fin: bolt finish:foil']);
const CANDY = world([['Rare Candy', 9]], { sets: [], kindNames: [], finishes: [], rarities: ['Rare'] });
assert.deepStrictEqual(also(CANDY, 'rare'), ['rar: rarity:rare']);
assert.deepStrictEqual(also(POKEMON, 'charizard'), []);

// A whole card name in quotes is that card alone; quotes round anything else are words.
const exactly = (line) => { const p = parseLine(line, MAGIC.ctx); return [p.exact, MAGIC.index.match(p.words, p.exact).map(m => m.entry.name), p.chips.map(c => c.val), p.also.length]; };
assert.deepStrictEqual(exactly('"lightning bolt"'), [true, ['Lightning Bolt'], [], 0]);
assert.deepStrictEqual(exactly('"Foil" m10'), [true, ['Foil'], ['Magic 2010'], 0], 'a card, whatever else the word means');
assert.deepStrictEqual(exactly('"lightning"'), [false, ['Lightning Bolt', 'Lightning Greaves', 'Lightning Helix', 'Lightning Strike'], [], 0]);
assert.deepStrictEqual(exactly('"sol ring" bolt'), [false, [], [], 0]);

// Taking a filter off gives the line without the words it was read from.
const line = 'Charizard 151 Holo over $5';
const parsed = parseLine(line, POKEMON.ctx);
assert.deepStrictEqual(parsed.chips.map(c => without(line, c)), ['Charizard Holo over $5', 'Charizard 151 over $5', 'Charizard 151 Holo']);
assert.ok(sameReading(parseLine('eevee', POKEMON.ctx), parseLine('eevee', POKEMON.ctx, { filters: true })));
assert.ok(!sameReading(parseLine('fire', POKEMON.ctx), parseLine('fire', POKEMON.ctx, { filters: true })));

// Nothing typed can break it.
for (const odd of ['"', '""', '-', '!', '::', ':', 'a:', '>', '<=', '-""', '#', '#/', '/', '()', 'constructor', '__proto__:x', 'toString', 'set:', 'set:""', 'is:constructor', 'x'.repeat(5000), '1 '.repeat(500)]) {
  for (const options of [{}, { filters: true }, { setNumbers: false }]) assert.doesNotThrow(() => parseLine(odd, POKEMON.ctx, options), odd.slice(0, 20));
}

// ---------------------------------------------------------------- names

const names = (w, words) => w.index.match(words).map(m => m.entry.name);
const ranks = (w, words) => Object.fromEntries(w.index.match(words).map(m => [m.entry.name, m.rank]));

assert.deepStrictEqual(ranks(POKEMON, ['charizard']), { Charizard: 0, 'Charizard ex': 1, 'Dark Charizard': 3, 'Mega Charizard X ex': 3, 'Radiant Charizard': 3 });
assert.deepStrictEqual(names(POKEMON, ['char']).slice(0, 5), ['Charizard', 'Charmander', 'Charmeleon', 'Charizard ex', 'Charcadet'], 'the names most cards have come first');
assert.deepStrictEqual(names(POKEMON, ['ex', 'mew']), ['Mew ex'], 'any order');
assert.strictEqual(ranks(POKEMON, ['pika', 'ex'])['Pikachu ex'], 4);
assert.deepStrictEqual(names(POKEMON, ['zard']).length, 5, 'from the middle of a word when nothing starts with it');
assert.deepStrictEqual(names(MAGIC, ['highsociety']), ['High-Society Hunter'], 'typed without its space');
assert.deepStrictEqual(names(POKEMON, ['フシギ']), ['Bulbasaur'], 'by the name printed on it');
assert.deepStrictEqual(names(POKEMON, ['ギダネ']), ['Bulbasaur'], 'anywhere in a name written without spaces');
assert.deepStrictEqual(names(POKEMON, ['xyzzy']), []);
assert.deepStrictEqual(names(POKEMON, []), []);

for (const [w, typed, meant] of [
  [POKEMON, 'charzard', 'charizard'], [POKEMON, 'pikachuu', 'pikachu'], [POKEMON, 'gegnar', 'gengar'], [POKEMON, 'bulbasuar', 'bulbasaur'],
  [POKEMON, 'dragonit', 'dragonite'], [POKEMON, 'nidorann', 'nidoran'], [MAGIC, 'lightening', 'lightning'], [MAGIC, 'conterspell', 'counterspell'], [MAGIC, 'thundermow', 'thundermaw'],
  [POKEMON, 'xyzzy', ''], [POKEMON, 'abc', ''],
]) assert.strictEqual(w.index.near(typed), meant, typed);

assert.deepStrictEqual(POKEMON.index.corrected(['charzard', 'ex'])[0], ['charizard', 'ex']);
assert.deepStrictEqual(POKEMON.index.corrected(['shiny', 'charizard'])[0], ['charizard'], 'a word no name has is left out');
assert.deepStrictEqual(POKEMON.index.corrected(['xyzzy']), []);
assert.deepStrictEqual(POKEMON.index.corrected(['charizard']), [], 'nothing to put right');

// A whole name with a slip in it, as a list has it: nearest first, and nothing far off.
const alike = (w, line) => w.index.alike(line).map(entry => entry.name);
for (const [w, typed, meant] of [
  [MAGIC, 'lightnig bolt', 'Lightning Bolt'], [MAGIC, 'lightning blot', 'Lightning Bolt'], [MAGIC, 'sol rnig', 'Sol Ring'], [MAGIC, 'fire ce', 'Fire // Ice'],
  [POKEMON, 'charizrd ex', 'Charizard ex'], [POKEMON, 'radient charizard', 'Radiant Charizard'],
]) assert.strictEqual(alike(w, typed)[0], meant, typed);
assert.deepStrictEqual([alike(MAGIC, 'counterspell of doom'), alike(POKEMON, 'mewt'), alike(POKEMON, 'abc'), alike(POKEMON, '')], [[], ['Mew'], [], []]);
assert.deepStrictEqual(POKEMON.index.corrected(['radiant', 'charziard'])[0], ['radiant', 'charizard']);
assert.deepStrictEqual(names(POKEMON, ['zard']).length > 0 && POKEMON.index.match(['zard'], false, false), [], 'not from inside a word where that is not wanted');

assert.deepStrictEqual(POKEMON.index.complete(['char']), ['charizard', 'charmander', 'charmeleon', 'charizard ex', 'charcadet']);
assert.deepStrictEqual(MAGIC.index.complete(['kom']), ['koma'], 'up to its comma');
assert.deepStrictEqual(POKEMON.index.complete(['charizard'])[0], 'charizard ex', 'never the line itself');
assert.deepStrictEqual(POKEMON.index.complete(['c']), [], 'one letter is too little to finish');

// Counting a card twice, or learning its printed name later, keeps one entry.
const grown = createNameIndex();
grown.add('Mew'); grown.add('Mew', ['ミュウ']); grown.add('Mew');
assert.strictEqual(grown.size, 1);
assert.strictEqual(grown.match(['mew'])[0].entry.n, 3);
assert.strictEqual(grown.match(['ミュウ'])[0].entry.name, 'Mew');
assert.ok(!grown.isWord('zub'));
grown.add('Zubat');
assert.ok(grown.isWord('zub') && grown.isPhrase('zubat'), 'a name added later is found');

// ---------------------------------------------------------------- underlining

assert.deepStrictEqual(marks('Charizard ex', ['char']), [['Char', true], ['izard ex', false]]);
assert.deepStrictEqual(marks('Mega Charizard X ex', ['ex', 'char']), [['Mega ', false], ['Char', true], ['izard X ', false], ['ex', true]]);
assert.deepStrictEqual(marks("Farfetch'd", ['farfetchd']), [["Farfetch'd", true]]);
assert.deepStrictEqual(marks('Flabébé', ['flabe']), [['Flabé', true], ['bé', false]]);
assert.deepStrictEqual(marks('フシギダネ', ['ギダ']), [['フシ', false], ['ギダ', true], ['ネ', false]]);
assert.deepStrictEqual(marks('Mew', []), [['Mew', false]]);
for (const name of ['Nidoran ♀', "Lt. Surge's Raichu", 'Æther Vial', '']) assert.strictEqual(marks(name, ['n', 'surges', 'aeth']).map(m => m[0]).join(''), name, 'nothing is lost');

// ---------------------------------------------------------------- speed

// A name index the size of Magic's: a keystroke has to be answered at once.
const big = createNameIndex();
const syllables = ['ka', 'ro', 'mi', 'ten', 'dra', 'gul', 'sha', 'vel', 'or', 'ith', 'qua', 'zen', 'bur', 'lim', 'pol', 'ast'];
let seed = 7;
const roll = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
const made = (n) => Array.from({ length: n }, () => syllables[roll(syllables.length)]).join('');
for (let i = 0; i < 30000; i++) big.add(`${made(2 + roll(2))} ${made(1 + roll(3))} ${made(2)}`, [], 1 + roll(5));
assert.ok(big.size > 25000, `${big.size} names`);
big.match(['ka']);
let slowest = 0;
for (const words of [['k'], ['ka'], ['karo'], ['karo', 'ten'], ['zenzen'], ['drashavel', 'orith']]) {
  const t = process.hrtime.bigint();
  big.match(words);
  slowest = Math.max(slowest, Number(process.hrtime.bigint() - t) / 1e6);
}
assert.ok(slowest < 250, `the slowest look-up took ${slowest.toFixed(1)} ms`);
const t = process.hrtime.bigint();
big.corrected(['karotxen', 'mizen']);
const fixing = Number(process.hrtime.bigint() - t) / 1e6;
assert.ok(fixing < 1500, `putting a word right took ${fixing.toFixed(1)} ms`);

console.log(`cardfind tests passed (slowest look-up ${slowest.toFixed(1)} ms, correction ${fixing.toFixed(1)} ms)`);
