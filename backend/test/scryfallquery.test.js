// The shared Scryfall-syntax module (shared/scryfallQuery.mjs): detection of syntax
// against plain card names, the grammar and its errors, and the evaluator the
// collection filter and the deck builder's collection search run over stored rows.
//
// The fixture is the row shape GET /api/collection hands the collection screen —
// colours as names in `types`, display-word rarities, the copy's printing,
// language and price — not Scryfall's own shape. No network, no database.
// No framework — plain node + assert. Run: `node test/scryfallquery.test.js`
const assert = require('assert');
const LANGUAGES = require('../../shared/languages.json');

// Type words as normalizeCard stores them in `subtypes`, so a row is complete
// with or without its type_line.
const card = (id, name, fields) => ({
  id, name, game: 'mtg', supertype: 'MTG', printed_name: null,
  subtypes: (fields.type_line || '').split(/[^A-Za-z]+/).filter(Boolean),
  types: [], color_identity: [], cmc: 0, rarity: 'Common', set_id: 'tst', set_name: 'Test', number: '1',
  language: 'English', printing: 'Normal', price_trend: 0, price_currency: 'USD',
  oracle_text: '', mana_cost: '', power: null, toughness: null, loyalty: null, keywords: [],
  ...fields,
});

const CARDS = [
  card('elves', 'Llanowar Elves', { type_line: 'Creature — Elf Druid', types: ['Green'], color_identity: ['Green'], cmc: 1, mana_cost: '{G}', power: '1', toughness: '1', oracle_text: '{T}: Add {G}.', set_id: 'm19', number: '314', price_trend: 0.25 }),
  card('bolt', 'Lightning Bolt', { type_line: 'Instant', types: ['Red'], color_identity: ['Red'], cmc: 1, mana_cost: '{R}', oracle_text: 'Lightning Bolt deals 3 damage to any target.', set_id: 'm10', number: '146', printing: 'Holofoil', price_trend: 2.5 }),
  card('bolt-ja', 'Lightning Bolt', { printed_name: '稲妻', language: 'Japanese', type_line: 'Instant', types: ['Red'], color_identity: ['Red'], cmc: 1, mana_cost: '{R}', oracle_text: 'Lightning Bolt deals 3 damage to any target.', set_id: 'sta', number: '42', price_trend: 1.2, price_currency: 'EUR' }),
  card('kenrith', 'Kenrith, the Returned King', { type_line: 'Legendary Creature — Human Noble', types: ['White'], color_identity: ['White', 'Blue', 'Black', 'Red', 'Green'], cmc: 5, mana_cost: '{4}{W}', power: '5', toughness: '5', oracle_text: '{R}: All creatures gain trample and haste until end of turn.\n{1}{G}: Put a +1/+1 counter on target creature.', rarity: 'Mythic', set_id: 'eld', number: '303', price_trend: 3 }),
  card('reef', 'Shivan Reef', { type_line: 'Land', color_identity: ['Blue', 'Red'], oracle_text: '{T}: Add {C}.\n{T}: Add {U} or {R}. Shivan Reef deals 1 damage to you.', rarity: 'Rare', set_id: 'dmu', number: '255', price_trend: 1 }),
  card('sol', 'Sol Ring', { type_line: 'Artifact', cmc: 1, mana_cost: '{1}', oracle_text: '{T}: Add {C}{C}.', rarity: 'Uncommon', set_id: 'c21', number: '263', price_trend: 1.5 }),
  card('forest', 'Forest', { type_line: 'Basic Land — Forest', color_identity: ['Green'], oracle_text: '({T}: Add {G}.)', set_id: 'lea', number: '294', price_trend: 0.1 }),
  card('fire-ice', 'Fire // Ice', { type_line: 'Instant // Instant', types: ['Red', 'Blue'], color_identity: ['Blue', 'Red'], cmc: 4, mana_cost: '{1}{R} // {1}{U}', oracle_text: 'Fire deals 2 damage divided as you choose among one or two targets.\n//\nTap target permanent.\nDraw a card.', rarity: 'Uncommon', set_id: 'apc', number: '128', price_trend: 0.8 }),
  card('signet', 'Azorius Signet', { printed_name: 'アゾリウスの印鑑', language: 'Japanese', type_line: 'Artifact', color_identity: ['White', 'Blue'], cmc: 2, mana_cost: '{2}', oracle_text: '{1}, {T}: Add {W}{U}.', rarity: 'Special', set_id: 'tsr', number: '400', price_trend: 0.5 }),
  card('dack', "Dack's Duplicate", { type_line: 'Creature — Shapeshifter', types: ['Blue', 'Red'], color_identity: ['Blue', 'Red'], cmc: 4, mana_cost: '{2}{U}{R}', power: '0', toughness: '0', keywords: ['Haste', 'Dethrone'], oracle_text: "You may have Dack's Duplicate enter the battlefield as a copy of any creature on the battlefield, except it has haste and dethrone.", rarity: 'Rare', set_id: 'cns', number: '51a', price_trend: 4 }),
  card('bears', 'Grizzly Bears', { type_line: 'Creature — Bear', types: ['Green'], color_identity: ['Green'], cmc: 2, mana_cost: '{1}{G}', power: '2', toughness: '2', set_id: 'lea', number: '189', price_trend: 0.3 }),
  card('angel', 'Serra Angel', { type_line: 'Creature — Angel', types: ['White'], color_identity: ['White'], cmc: 5, mana_cost: '{3}{W}{W}', power: '4', toughness: '4', keywords: ['Flying', 'Vigilance'], oracle_text: 'Flying, vigilance', rarity: 'Uncommon', set_id: 'dom', number: '33', printing: 'Holofoil', price_trend: 0.4 }),
  card('goyf', 'Tarmogoyf', { type_line: 'Creature — Lhurgoyf', types: ['Green'], color_identity: ['Green'], cmc: 2, mana_cost: '{1}{G}', power: '*', toughness: '1+*', oracle_text: "Tarmogoyf's power is equal to the number of card types among cards in all graveyards and its toughness is equal to that number plus 1.", rarity: 'Rare', set_id: 'fut', number: '153', price_trend: 12 }),
  card('jace', 'Jace, the Mind Sculptor', { type_line: 'Legendary Planeswalker — Jace', types: ['Blue'], color_identity: ['Blue'], cmc: 4, mana_cost: '{2}{U}{U}', loyalty: '3', oracle_text: "+2: Look at the top card of target player's library. You may put that card on the bottom of that player's library.", rarity: 'Mythic', set_id: 'wwk', number: '31', price_trend: 25 }),
  card('finks', 'Kitchen Finks', { type_line: 'Creature — Ouphe', types: ['Green', 'White'], color_identity: ['Green', 'White'], cmc: 3, mana_cost: '{1}{G/W}{G/W}', power: '3', toughness: '2', keywords: ['Persist'], oracle_text: 'When Kitchen Finks enters the battlefield, you gain 2 life.\nPersist', rarity: 'Uncommon', set_id: 'shm', number: '229', price_trend: 0.6 }),
  card('probe', 'Gitaxian Probe', { type_line: 'Sorcery', types: ['Blue'], color_identity: ['Blue'], cmc: 1, mana_cost: '{U/P}', oracle_text: "({U/P} can be paid with either {U} or 2 life.)\nLook at target player's hand.\nDraw a card.", set_id: 'nph', number: '35', price_trend: 0.2 }),
  card('delver', 'Delver of Secrets', { type_line: 'Creature — Human Wizard // Creature — Human Insect', types: ['Blue'], color_identity: ['Blue'], cmc: 1, mana_cost: '{U}', power: '1', toughness: '1', keywords: ['Transform'], oracle_text: 'At the beginning of your upkeep, look at the top card of your library. You may reveal that card. If an instant or sorcery card is revealed this way, transform Delver of Secrets.\n//\nFlying', set_id: 'isd', number: '51', price_trend: 0.5 }),
  // Cached before rules text was stored: no type line, text, cost or keywords —
  // only the type words card_cache always had.
  card('counter', 'Counterspell', { type_line: undefined, subtypes: ['Instant'], types: ['Blue'], color_identity: ['Blue'], cmc: 2, oracle_text: null, mana_cost: null, keywords: null, rarity: 'Uncommon', set_id: '7ed', number: '67', price_trend: 1 }),
  card('katana', 'Ancestral Katana', { printed_name: 'Katana der Ahnen', language: 'German', type_line: 'Artifact — Equipment', cmc: 1, mana_cost: '{1}', keywords: ['Equip'], oracle_text: 'Equipped creature gets +1/+1.\nEquip {1}', set_id: 'neo', number: '1', price_trend: 0.1 }),
  card('emrakul', 'Emrakul, the Aeons Torn', { type_line: 'Legendary Creature — Eldrazi', cmc: 15, mana_cost: '{15}', power: '15', toughness: '15', keywords: ['Flying', 'Protection', 'Annihilator'], oracle_text: "This spell can't be countered.\nWhen you cast this spell, take an extra turn after this one.\nFlying, protection from spells that are one or more colors, annihilator 6", rarity: 'Mythic', set_id: 'roe', number: '4', printing: 'Holofoil', price_trend: 40 }),
  card('limdul', 'Lim-Dûl the Necromancer', { type_line: 'Legendary Creature — Human Wizard', types: ['Black'], color_identity: ['Black'], cmc: 7, mana_cost: '{5}{B}{B}', power: '4', toughness: '4', oracle_text: 'Whenever a creature an opponent controls dies, you may pay {1}{B}. If you do, return that card to the battlefield under your control.', rarity: 'Rare', set_id: 'tsb', number: '49', price_trend: 2 }),
];
const ALL_IDS = CARDS.map(c => c.id).sort();

// Copies as the collection screen filters them, from every game: one row per
// physical copy (GET /api/collection), plus the stack_count, tag_names and
// location_name the screen attaches. "Today" is NOW, a month's last day, so
// counting back a month has to land on February's last.
const NOW = Date.UTC(2026, 2, 31, 12, 0, 0); // 2026-03-31, 12:00 UTC
const copy = (id, name, fields) => ({
  id, name, game: 'pokemon', printed_name: null, set_id: 'tst', set_name: 'Test', number: '1', rarity: 'Common',
  language: 'English', condition: 'Near Mint', printing: 'Normal', grader: 'Raw', grade: null,
  is_trade: 0, favorite: 0, signed: 0, altered: 0, misprint: 0, proxy: 0, notes: '', quantity: 1,
  purchase_price: null, price_trend: 0, price_currency: 'USD', added_at: '2026-01-15 12:00:00',
  location_id: null, location_name: null, stack_count: 1, tag_names: [],
  ...fields,
});
const COPIES = [
  copy('pika', 'Pikachu', { printing: 'Reverse Holofoil', is_trade: 1, purchase_price: 2, price_trend: 3.5,
    location_id: 1, location_name: 'Red Binder', tag_names: ['To Grade', 'Trade Bait'], added_at: '2026-03-31 08:00:00',
    stack_count: 3, notes: 'Pulled at league night' }),
  copy('zard', 'Charizard', { condition: 'Lightly Played', printing: 'Holofoil', favorite: 1, grader: 'PSA', grade: 9,
    purchase_price: 100, price_trend: 80, location_id: 2, location_name: 'Slab Box', tag_names: ['Grails'],
    added_at: '2026-03-01 23:59:59' }),
  copy('mew', 'Mew', { condition: 'Moderately Played', printing: '1st Edition', signed: 1, purchase_price: 0,
    price_trend: 40, added_at: '2025-06-15 10:00:00', notes: 'Signed by the illustrator' }),
  // A raw row's list columns are JSON text.
  copy('elsa', 'Elsa - Snow Queen', { game: 'lorcana', condition: 'Heavily Played', printing: 'Holofoil', altered: 1,
    purchase_price: 5, price_trend: 0, location_id: 3, location_name: 'Lorcana Deck Box', tag_names: '["Grails"]',
    added_at: '2024-12-31 23:00:00', stack_count: 2 }),
  copy('bolt', 'Lightning Bolt', { game: 'mtg', type_line: 'Instant', condition: 'Damaged', printing: 'Etched',
    misprint: 1, language: 'Japanese', purchase_price: 1.1, price_trend: 2.3, price_currency: 'EUR', location_id: 1,
    location_name: 'Red Binder', added_at: '2026-02-28T22:00:00Z', stack_count: 4 }),
  // A proxy is worth nothing: its 0 is a value, not a missing price.
  copy('sol', 'Sol Ring', { game: 'mtg', type_line: 'Artifact', proxy: 1, purchase_price: 0.5, price_trend: 0,
    added_at: '2026-03-24 00:00:00' }),
  // Nothing set: no condition (Near Mint), no finish (Normal), no grader (raw), a
  // blank price paid, no date, no tags, no stack count (its own quantity), and a
  // flag as text.
  copy('dragon', 'Blue-Eyes White Dragon', { game: 'yugioh', condition: null, printing: null, grader: null,
    favorite: '1', purchase_price: '', price_trend: 12, location_id: 4, location_name: 'Binder of Dragons',
    added_at: null, stack_count: undefined, quantity: 2, tag_names: undefined, notes: null }),
  // In a container named "Unsorted Pile", which is still a container. Added at
  // 03:00 on March 1st in UTC+5, which is still February 28th in UTC.
  copy('eevee', 'Eevee', { printing: 'Promo', purchase_price: 3, price_trend: 3, location_id: 5,
    location_name: 'Unsorted Pile', tag_names: ['to grade '], added_at: '2026-03-01T03:00:00+05:00', stack_count: 2 }),
];
const COPY_IDS = COPIES.map(c => c.id).sort();
const allBut = (...ids) => COPY_IDS.filter(id => !ids.includes(id));

async function main() {
  const { looksLikeSyntax, parseQuery, compileFilter, someTerm, splitDirectives, asksPrinting, QuerySyntaxError, ERROR_CODES } = await import('../../shared/scryfallQuery.mjs');
  const ids = (q) => {
    const matches = compileFilter(q, { languages: LANGUAGES });
    return CARDS.filter(c => matches(c)).map(c => c.id).sort();
  };
  const codeOf = (fn) => {
    try { fn(); } catch (err) {
      assert.ok(err instanceof QuerySyntaxError, `expected a QuerySyntaxError, got ${err && err.stack}`);
      assert.ok(ERROR_CODES.includes(err.code), `${err.code} has a message`);
      return err.code;
    }
    return null;
  };
  let checks = 0;

  // ---- 1. Detection: syntax versus a plain card name. A name must keep its old
  // search path, so every one of these real card names stays plain.
  const PLAIN = [
    'Lightning Bolt', 'Fire // Ice', 'Who // What // When // Where // Why', 'Circle of Protection: Red',
    'Fight or Flight', 'Life and Limb', 'Lim-Dûl the Necromancer', 'Ach! Hans, Run!', 'Kaboom!',
    'Who/What/When/Where/Why', '_____ Goblin', "Urza's Saga", '+2 Mace', 'Jace, the Mind Sculptor',
    'Kangaskhan 5/64', '稲妻', '', '   ', 'protection:',
    // The collection box takes syntax for every game, so other games' names (and
    // the set codes and numbers typed there) must stay plain too.
    'Type: Null', 'Porygon-Z', 'Ho-Oh', "Farfetch'd", 'Nidoran♀', 'Mr. Mime', 'Pikachu V', 'Charizard ex',
    'Mickey Mouse - Brave Little Tailor', 'Elsa - Snow Queen', 'Number 39: Utopia', 'D/D/D Wave King Caesar',
    'Blue-Eyes White Dragon', 'Destiny HERO - Malicious', 'Monkey.D.Luffy', 'sv3pt5', 'swsh12pt5-160', '025/198',
  ];
  for (const q of PLAIN) { assert.strictEqual(looksLikeSyntax(q), false, `${JSON.stringify(q)} is a plain name`); checks++; }
  const SYNTAX = [
    't:creature', 'T:Creature', 'cmc<=3', 'c!=g', 'pow>=4', '-t:land', 'bolt -shock', '"lightning bolt"',
    '(bolt)', '!fire', '!"fire // ice"', '/^gob/', 'name:/bolt/', 'o:"draw a card"', 's:mh3 145',
    'otaq:ramp', 'Circle of Protection:Red', 'Kongming, "Sleeping Dragon"', 'B.F.M. (Big Furry Monster)',
    't:creature c:g cmc<=3 o:"draw a card" r:rare s:mh3 pow>=4 is:foil',
    // The collection's own keywords.
    'is:trade', 'is:fav', 'not:proxy', '-is:graded', 'cond:lp', 'cond>=lp', 'condition:"near mint"', 'finish:foil',
    'print:rh', 'qty>1', 'quantity>=4', 'paid<5', 'value>=10', 'gain<-5', 'note:gift', 'notes:"from dad"',
    'tag:"to grade"', 'box:binder', 'container:"deck box"', 'added<30d', 'added>=2026-01-01', 'pikachu is:foil',
  ];
  for (const q of SYNTAX) { assert.strictEqual(looksLikeSyntax(q), true, `${JSON.stringify(q)} is syntax`); checks++; }

  // ---- 2. Grammar: what Scryfall documents parses.
  const PARSES = [
    'c:wu', 'c>=wu', 'c=wu', 'c<=wu', 'c!=g', 'c:m', 'c=2', 'c:esper', 'c:azorius', 'c:quandrix', 'c:colorless',
    'id:g', 'id<=esper', 'ci:c', 'commander:wu', 'id>=2', 'colour:r',
    't:"legendary creature"', 't=creature', 't:elf -t:druid',
    'o:"draw a card"', 'o:/^\\{T\\}:/', 'fo:flying', 'kw:"first strike"', 'm:{G}{G}', 'm>={2}{U}', 'm:2WW',
    'devotion:{g}{g}{g}', 'produces:g',
    'mv=even', 'mv:odd', 'cmc>=3', 'manavalue<2', 'pow>=5', 'tou<pow', 'pt>=10', 'loy=3', 'def:4',
    'r>rare', 'r:s', 'r:b', 'r>=u', 'rarity!=common',
    's:lea', 'e:m10', 'edition:eld', 'cn>100', 'cn:51a', 'b:ktk', 'st:core', 'in:lea', 'cube:vintage',
    'f:edh', 'legal:modern', 'banned:modern', 'restricted:vintage',
    'usd>5', 'eur<1', 'tix>=0.5',
    'a:"rk post"', 'artists>1', 'ft:"sorrow"', 'wm:orzhov', 'border:black', 'frame:2015', 'stamp:oval', 'game:paper',
    'year>=2024', 'date>=2024-01-01', 'new:art', 'prints>50', 'sets>20', 'papersets<3', 'illustrations>3', 'lore:urza',
    'is:foil', 'is:commander', 'not:reprint', 'has:watermark', 'layout:split',
    'oracleid:4457ed35-7c10-48c8-9776-456485fdf070', 'otag:ramp', 'oracletag:removal', 'function:card-draw',
    'atag:dragon', 'art:squirrel', 'arttag:"sword"',
    '!"lightning bolt"', '!fire', 'name:/^light/', '/bolt$/', 'name=bolt',
    'include:extras', 'unique:prints', 'order:usd', 'direction:desc', 'prefer:newest', 'display:text',
    'lang:any', 'lang:ja', 'language:japanese',
    '(t:elf or t:goblin) c:g', '-(r:c or r:u)', 't:elf and c:g', 'bolt or shock', '-"lightning"', 'T:ELF OR T:GOBLIN',
    'Circle of Protection: Red set:lea', 'Fire // Ice t:instant', '-!fire', '((t:elf))',
  ];
  for (const q of PARSES) { assert.doesNotThrow(() => parseQuery(q), `${q} should parse`); checks++; }

  // ---- 3. The tree itself.
  assert.deepStrictEqual(parseQuery('t:creature c:g'), { type: 'and', terms: [
    { type: 'term', keyword: 'type', typed: 't', cmp: ':', value: 'creature', quoted: false, regex: false },
    { type: 'term', keyword: 'color', typed: 'c', cmp: ':', value: 'g', quoted: false, regex: false },
  ] });
  const prec = parseQuery('a b or c');
  assert.strictEqual(prec.type, 'or', 'or binds loosest');
  assert.strictEqual(prec.terms[0].type, 'and');
  assert.strictEqual(parseQuery('-(r:c or r:u)').type, 'not', 'a negated group');
  assert.strictEqual(parseQuery('-(r:c or r:u)').term.type, 'or');
  assert.strictEqual(parseQuery('cmc<=3').keyword, 'manavalue', 'aliases fold to one keyword');
  assert.strictEqual(parseQuery('cmc<=3').typed, 'cmc', 'the typed spelling is kept for messages');
  assert.strictEqual(parseQuery('e:m10').keyword, 'set');
  assert.strictEqual(parseQuery('ci:wu').keyword, 'identity');
  assert.deepStrictEqual(parseQuery('o:"draw a card"').value, 'draw a card');
  assert.strictEqual(parseQuery('o:"say \\"hi\\""').value, 'say "hi"', 'an escaped quote inside quotes');
  assert.strictEqual(parseQuery('o:/^\\{T\\}:/').regex, true);
  assert.strictEqual(parseQuery('o:/^\\{T\\}:/').value, '^\\{T\\}:', 'regex escapes are kept as typed');
  assert.ok(parseQuery('Circle of Protection: Red set:lea').terms.some(t => t.type === 'name' && t.value === 'Protection:'),
    '"Protection:" before a space is part of a name');
  assert.ok(parseQuery('Fire // Ice t:instant').terms.some(t => t.type === 'name' && t.value === '//'), '// is a word');
  assert.deepStrictEqual(parseQuery('"or" t:elf').terms[0], { type: 'name', value: 'or', quoted: true }, 'a quoted "or" is a name');
  assert.deepStrictEqual(parseQuery('!"Fire // Ice"'), { type: 'name', value: 'Fire // Ice', exact: true, quoted: true });
  assert.strictEqual(someTerm(parseQuery('t:elf (c:g or -lang:ja)'), n => n.keyword === 'lang'), true, 'someTerm looks inside groups and negations');
  assert.strictEqual(someTerm(parseQuery('t:elf c:g'), n => n.keyword === 'lang'), false);

  // Display options apart from what they are typed among, where that can be done.
  for (const [q, query, directives] of [
    ['t:goblin order:cmc', 't:goblin', ['order:cmc']],
    ['unique:art t:goblin or t:elf direction:desc', 't:goblin or t:elf', ['unique:art', 'direction:desc']],
    ['o:"order:cmc  now" prefer:"oldest" t:elf', 'o:"order:cmc  now" t:elf', ['prefer:"oldest"']],
    ['order:cmc', '', ['order:cmc']],
    ['(t:goblin order:cmc) c:r', '(t:goblin order:cmc) c:r', []],
    ['order:cmc or t:elf', 'order:cmc or t:elf', []],
    ['lightning bolt', 'lightning bolt', []],
  ]) { assert.deepStrictEqual(splitDirectives(q), { query, directives }, q); checks++; }

  // About a card whichever printing of it, or about one printing.
  for (const q of ['t:goblin c:r', 'mv<=2 or pow>4', 'f:modern', 'otag:removal order:cmc', 'is:commander', '-is:permanent', 't:elf unique:cards']) { assert.strictEqual(asksPrinting(parseQuery(q)), false, q); checks++; }
  for (const q of ['t:goblin set:m10', 'usd<1', 'border:white', 'is:foil', 't:elf (c:g or -a:"rk post")', 'year:2020', 't:elf unique:art']) { assert.strictEqual(asksPrinting(parseQuery(q)), true, q); checks++; }
  checks += 20;

  // ---- 4. Syntax that cannot be read is NAMED, never silently empty.
  const ERRORS = [
    ['', 'empty'], ['   ', 'empty'],
    ['o:"draw a card', 'unterminatedQuote'], ['"lightning bolt', 'unterminatedQuote'], ['foo"bar', 'unterminatedQuote'],
    ['name:/^light', 'unterminatedRegex'], ['/bolt', 'unterminatedRegex'],
    ['(t:elf', 'unbalancedParens'], ['t:elf)', 'unbalancedParens'], ['((t:elf)', 'unbalancedParens'], [')(', 'unbalancedParens'],
    ['()', 'emptyGroup'], ['t:elf ()', 'emptyGroup'],
    ['-', 'danglingNegation'], ['t:elf -', 'danglingNegation'], ['(t:elf -)', 'danglingNegation'],
    ['or', 'danglingOperator'], ['bolt or', 'danglingOperator'], ['or bolt', 'danglingOperator'],
    ['bolt or or shock', 'danglingOperator'], ['and', 'danglingOperator'], ['t:elf and', 'danglingOperator'],
    ['(or t:elf)', 'danglingOperator'],
    ['t:', 'emptyValue'], ['cmc>=', 'emptyValue'], ['c:(', 'emptyValue'], ['name: bolt', 'emptyValue'], ['(t:)', 'emptyValue'],
    ['otaq:ramp', 'unknownKeyword'], ['foo=bar', 'unknownKeyword'], ['t:elf protection:red', 'unknownKeyword'],
  ];
  for (const [q, code] of ERRORS) { assert.strictEqual(codeOf(() => parseQuery(q)), code, `${JSON.stringify(q)} -> ${code}`); checks++; }
  const unknown = (() => { try { parseQuery('t:elf otaq:ramp'); } catch (e) { return e; } })();
  assert.deepStrictEqual(unknown.params, { keyword: 'otaq:' });
  assert.strictEqual(unknown.message, '"otaq:" isn\'t a Scryfall keyword', 'the message names the key');

  // ---- 5. Evaluation over stored rows.
  const EXPECT = [
    ['t:creature', ['angel', 'bears', 'dack', 'delver', 'elves', 'emrakul', 'finks', 'goyf', 'kenrith', 'limdul']],
    ['t:creature c:g', ['bears', 'elves', 'finks', 'goyf']],
    ['t:creature c:g cmc<=3', ['bears', 'elves', 'finks', 'goyf']],
    ['t:legendary', ['emrakul', 'jace', 'kenrith', 'limdul']],
    ['t:"legendary creature"', ['emrakul', 'kenrith', 'limdul']],
    ['t:instant', ['bolt', 'bolt-ja', 'counter', 'fire-ice']],
    ['-t:land t:artifact', ['katana', 'signet', 'sol']],
    ['t:elf', ['elves']],
    ['t=elf', ['elves']],
    ['t!=creature t:artifact', ['katana', 'signet', 'sol']],
    // colours: c: means "at least", id: means "fits within"
    ['c:g', ['bears', 'elves', 'finks', 'goyf']],
    ['c=gw', ['finks']],
    ['c>=ur', ['dack', 'fire-ice']],
    ['c:m', ['dack', 'finks', 'fire-ice']],
    ['c=2', ['dack', 'finks', 'fire-ice']],
    ['c:c', ['emrakul', 'forest', 'katana', 'reef', 'signet', 'sol']],
    ['c!=g', ALL_IDS.filter(id => !['bears', 'elves', 'goyf'].includes(id))],
    ['c:izzet', ['dack', 'fire-ice']],
    ['id:g', ['bears', 'elves', 'emrakul', 'forest', 'goyf', 'katana', 'sol']],
    ['id<=izzet', ['bolt', 'bolt-ja', 'counter', 'dack', 'delver', 'emrakul', 'fire-ice', 'jace', 'katana', 'probe', 'reef', 'sol']],
    ['id=wubrg', ['kenrith']],
    ['id:esper', ['angel', 'counter', 'delver', 'emrakul', 'jace', 'katana', 'limdul', 'probe', 'signet', 'sol']],
    // mana value and mana cost
    ['cmc<=1', ['bolt', 'bolt-ja', 'delver', 'elves', 'forest', 'katana', 'probe', 'reef', 'sol']],
    ['mv=even', ['bears', 'counter', 'dack', 'fire-ice', 'forest', 'goyf', 'jace', 'reef', 'signet']],
    ['cmc>=5', ['angel', 'emrakul', 'kenrith', 'limdul']],
    ['m:{G}', ['bears', 'elves', 'goyf']],
    ['m:2WW', ['angel']],
    ['m={1}{G}', ['bears', 'goyf']],
    ['m:{G/W}', ['finks']],
    ['m:{w/g}', ['finks'], 'hybrid halves in either order'],
    ['m>={U}{R}', ['dack'], 'a split card matches face by face, not across faces'],
    ['m:{1}{U}', ['dack', 'fire-ice', 'jace'], 'either face of Fire // Ice'],
    ['m<={1}{G}', ['bears', 'elves', 'forest', 'goyf', 'katana', 'reef', 'sol'], 'a land costs nothing, which fits in anything'],
    // power, toughness, loyalty
    ['pow>=4', ['angel', 'emrakul', 'kenrith', 'limdul']],
    ['tou<pow', ['finks']],
    ['pow=0', ['dack', 'goyf'], '* counts as 0'],
    ['pt>=10', ['emrakul', 'kenrith']],
    ['loy=3', ['jace']],
    ['loy>=3 t:planeswalker', ['jace']],
    // rarity: Scryfall's order, special and mythic above rare
    ['r:rare', ['dack', 'goyf', 'limdul', 'reef']],
    ['r>rare', ['emrakul', 'jace', 'kenrith', 'signet']],
    ['r:m', ['emrakul', 'jace', 'kenrith']],
    ['r<=u t:instant', ['bolt', 'bolt-ja', 'counter', 'fire-ice']],
    ['r:s', ['signet']],
    ['rarity!=common r<rare', ['angel', 'counter', 'finks', 'fire-ice', 'sol']],
    // set and collector number
    ['s:lea', ['bears', 'forest']],
    ['e:m10', ['bolt']],
    ['S:LEA', ['bears', 'forest'], 'keywords and codes ignore case'],
    ['s:lea cn>200', ['forest']],
    ['cn:51a', ['dack']],
    ['cn>=50 cn<52', ['dack', 'delver'], '51a counts as 51'],
    ['cn:0146', ['bolt'], 'leading zeros'],
    // rules text
    ['o:"draw a card"', ['fire-ice', 'probe']],
    ['o:~', ['bolt', 'bolt-ja', 'dack', 'delver', 'finks', 'goyf', 'reef'], '~ is the card\'s own name'],
    ['o:"~ deals"', ['bolt', 'bolt-ja', 'reef']],
    ['o:flying', ['angel', 'delver', 'emrakul'], 'either face'],
    ['o:draw', ['fire-ice', 'probe'], 'a row with no stored text never matches'],
    ['-o:draw t:instant', ['bolt', 'bolt-ja', 'counter']],
    ['fo:persist', ['finks']],
    ['kw:flying', ['angel', 'emrakul']],
    ['kw:haste', ['dack']],
    ['kw:dethrone or kw:persist', ['dack', 'finks']],
    ['kw:fly', [], 'a keyword is matched whole'],
    // the copy: finish, language, price
    ['is:foil', ['angel', 'bolt', 'emrakul']],
    ['is:nonfoil t:creature c:w', ['finks', 'kenrith']],
    ['not:foil r:mythic', ['jace', 'kenrith']],
    ['lang:ja', ['bolt-ja', 'signet']],
    ['language:german', ['katana']],
    ['lang:zhs', [], 'Scryfall\'s code for a language nobody here owns'],
    ['lang:any t:artifact', ['katana', 'signet', 'sol']],
    ['-lang:en t:instant', ['bolt-ja']],
    ['usd>5', ['emrakul', 'goyf', 'jace']],
    ['eur>=1', ['bolt-ja'], 'a euro-priced copy has no dollar price, and vice versa'],
    ['usd<1 t:creature', ['angel', 'bears', 'delver', 'elves', 'finks']],
    // is: shortcuts the stored rows can answer
    ['is:permanent c:c', ['emrakul', 'forest', 'katana', 'reef', 'signet', 'sol']],
    ['is:spell c:u', ['counter', 'dack', 'delver', 'fire-ice', 'jace', 'probe']],
    ['is:historic', ['emrakul', 'jace', 'katana', 'kenrith', 'limdul', 'signet', 'sol']],
    ['is:vanilla', ['bears']],
    ['is:bear', ['bears']],
    ['is:hybrid', ['finks']],
    ['is:phyrexian', ['probe']],
    ['is:commander', ['emrakul', 'kenrith', 'limdul']],
    // names: words, phrases, exact names, printed names, accents
    ['bolt', ['bolt', 'bolt-ja']],
    ['稲妻', ['bolt-ja']],
    ['アゾリウス', ['signet']],
    ['"lightning bolt"', ['bolt', 'bolt-ja']],
    ['!fire', ['fire-ice'], 'an exact name matches either half of a split card'],
    ['!"lightning bolt"', ['bolt', 'bolt-ja']],
    ['!lightning', [], 'exact is not partial'],
    ['name:goyf', ['goyf']],
    ['name!=bolt t:instant', ['counter', 'fire-ice']],
    ['lim-dul', ['limdul'], 'accents fold'],
    ['ahnen', ['katana'], 'the printed name of a German copy'],
    // composition
    ['t:elf or t:goblin', ['elves']],
    ['(t:elf or t:instant) -c:r', ['counter', 'elves']],
    ['-(r:c or r:u)', ['dack', 'emrakul', 'goyf', 'jace', 'kenrith', 'limdul', 'reef', 'signet']],
    ['t:elf and c:g', ['elves']],
    ['c:r -is:foil', ['bolt-ja', 'dack', 'fire-ice']],
    ['t:instant c:u', ['counter', 'fire-ice'], 'an old row still answers from its type words and colours'],
    ['m:{U}{U}', ['jace'], 'an old row with no stored cost never matches'],
    ['t:creature unique:prints order:name', ['angel', 'bears', 'dack', 'delver', 'elves', 'emrakul', 'finks', 'goyf', 'kenrith', 'limdul'], 'directives never filter'],
    ['t:creature c:g cmc<=3 o:"draw a card" r:rare s:mh3 pow>=4 is:foil', []],
  ];
  for (const [q, want, why] of EXPECT) { assert.deepStrictEqual(ids(q), [...want].sort(), `${q}${why ? ` (${why})` : ''}`); checks++; }

  // ---- 6. What the stored rows cannot answer is an error at compile time —
  // before a single row is looked at — never a quietly empty result.
  const LOCAL_ERRORS = [
    ['otag:ramp', 'unsupportedKeyword', { keyword: 'otag:' }],
    ['f:edh', 'unsupportedKeyword', { keyword: 'f:' }],
    ['a:"rk post"', 'unsupportedKeyword', { keyword: 'a:' }],
    ['tix>1', 'unsupportedKeyword', { keyword: 'tix:' }],
    ['def:4', 'unsupportedKeyword', { keyword: 'def:' }],
    ['t:elf or otag:ramp', 'unsupportedKeyword', { keyword: 'otag:' }],
    ['is:reprint', 'unsupportedValue', { term: 'is:reprint' }],
    ['not:promo', 'unsupportedValue', { term: 'not:promo' }],
    ['name:/^light/', 'regexUnsupported', {}],
    ['/bolt/', 'regexUnsupported', {}],
    ['o:/draw/', 'regexUnsupported', {}],
    ['t>creature', 'unsupportedComparator', { keyword: 't', comparator: '>' }],
    ['s>lea', 'unsupportedComparator', { keyword: 's', comparator: '>' }],
    ['mv>even', 'unsupportedComparator', { keyword: 'mv', comparator: '>' }],
    ['cmc>=abc', 'invalidNumber', { term: 'cmc>=abc' }],
    ['pow>x', 'invalidNumber', { term: 'pow>x' }],
    ['cn>abc', 'invalidNumber', { term: 'cn>abc' }],
    ['usd>cheap', 'invalidNumber', { term: 'usd>cheap' }],
    ['c:yore', 'invalidColor', { value: 'yore' }],
    ['id:purple', 'invalidColor', { value: 'purple' }],
    ['r:legendary', 'invalidRarity', { value: 'legendary' }],
    ['m:hello', 'invalidMana', { value: 'hello' }],
    ['lang:klingon', 'invalidLanguage', { value: 'klingon' }],
  ];
  for (const [q, code, params] of LOCAL_ERRORS) {
    let caught = null;
    try { compileFilter(q, { languages: LANGUAGES }); } catch (err) { caught = err; }
    assert.ok(caught instanceof QuerySyntaxError, `${q} must not compile`);
    assert.strictEqual(caught.code, code, `${q} -> ${code}`);
    assert.deepStrictEqual(caught.params, params, `${q} params`);
    checks++;
  }
  assert.ok(/otag:.*only works when you search all cards/.test(new QuerySyntaxError('unsupportedKeyword', { keyword: 'otag:' }).message));
  // The parse alone accepts them: card search sends them on to Scryfall.
  for (const [q] of LOCAL_ERRORS.filter(([, code]) => code !== 'invalidLanguage')) assert.doesNotThrow(() => parseQuery(q), q);

  // ---- 7. Rows arriving straight from SQLite (JSON text for list columns) read
  // the same as parsed ones.
  const raw = { ...CARDS.find(c => c.id === 'angel'), types: '["White"]', color_identity: '["White"]', keywords: '["Flying","Vigilance"]', subtypes: '["Creature","Angel"]' };
  assert.strictEqual(compileFilter('c:w kw:flying t:angel', { languages: LANGUAGES })(raw), true);
  checks++;

  // ---- 8. The collection's own keywords. They ask about the copy, so they answer
  // for every game's rows — but only on the collection screen. Everywhere else
  // the query is Scryfall's (card search sends it there; the deck builder speaks
  // the same), and to Scryfall they are unknown keywords, as they always were.
  const inCollection = { languages: LANGUAGES, collection: true, now: NOW };
  const copyIds = (q, options = inCollection) => {
    const matches = compileFilter(q, options);
    return COPIES.filter(c => matches(c)).map(c => c.id).sort();
  };
  const COPY_SPELLINGS = {
    cond: ['cond', 'condition'], finish: ['finish', 'print'], qty: ['qty', 'quantity'], paid: ['paid'],
    value: ['value'], gain: ['gain'], note: ['note', 'notes'], tag: ['tag'], box: ['box', 'container'], added: ['added'],
  };
  for (const [keyword, typings] of Object.entries(COPY_SPELLINGS)) {
    for (const typed of typings) {
      const node = parseQuery(`${typed}:x`, { collection: true });
      assert.deepStrictEqual(node, { type: 'term', keyword, typed, cmp: ':', value: 'x', quoted: false, regex: false }, `${typed}: is ${keyword}`);
      assert.strictEqual(codeOf(() => parseQuery(`${typed}:x`)), 'unknownKeyword', `${typed}: stays unknown outside the collection`);
      assert.deepStrictEqual((() => { try { parseQuery(`t:elf ${typed}>=1`); } catch (e) { return e.params; } })(), { keyword: `${typed}>=` });
      checks += 3;
    }
  }
  assert.deepStrictEqual(parseQuery('condition>="Near Mint" -tag:"to grade"', { collection: true }), { type: 'and', terms: [
    { type: 'term', keyword: 'cond', typed: 'condition', cmp: '>=', value: 'Near Mint', quoted: true, regex: false },
    { type: 'not', term: { type: 'term', keyword: 'tag', typed: 'tag', cmp: ':', value: 'to grade', quoted: true, regex: false } },
  ] });
  // An AST from the collection's parse still answers someTerm.
  assert.strictEqual(someTerm(parseQuery('t:elf (box:binder or -lang:ja)', { collection: true }), n => n.keyword === 'box'), true);
  checks += 2;

  const COPY_EXPECT = [
    // condition, best to worst: nm > lp > mp > hp > dmg; a row without one is Near Mint
    ['cond:nm', ['dragon', 'eevee', 'pika', 'sol']],
    ['cond=lp', ['zard']],
    ['condition:mp', ['mew']],
    ['cond:hp', ['elsa']],
    ['cond:dmg', ['bolt']],
    ['cond:"near mint"', ['dragon', 'eevee', 'pika', 'sol'], 'the full name'],
    ['cond:lightly-played', ['zard'], 'spelled with a hyphen'],
    ['COND:Damaged', ['bolt'], 'case'],
    ['cond>=lp', ['dragon', 'eevee', 'pika', 'sol', 'zard'], 'LP or better'],
    ['cond>lp', ['dragon', 'eevee', 'pika', 'sol']],
    ['cond<nm', ['bolt', 'elsa', 'mew', 'zard'], 'anything played'],
    ['cond<=mp', ['bolt', 'elsa', 'mew']],
    ['cond<hp', ['bolt']],
    ['cond!=nm', ['bolt', 'elsa', 'mew', 'zard']],
    ['-cond:nm', ['bolt', 'elsa', 'mew', 'zard']],
    // finish: exactly one stored finish; Magic's and Lorcana's foil is Holofoil
    ['finish:normal', ['dragon', 'sol'], 'a row without a finish is Normal'],
    ['finish:nonfoil', ['dragon', 'sol']],
    ['finish:foil', ['elsa', 'zard']],
    ['finish:holo', ['elsa', 'zard']],
    ['print:holofoil', ['elsa', 'zard']],
    ['finish:reverse', ['pika']],
    ['finish:rh', ['pika']],
    ['finish:"Reverse Holofoil"', ['pika']],
    ['finish:etched', ['bolt']],
    ['finish:1st', ['mew']],
    ['finish:first', ['mew']],
    ['finish:"1st Edition"', ['mew']],
    ['finish:promo', ['eevee']],
    ['finish=foil', ['elsa', 'zard']],
    ['finish!=normal', ['bolt', 'eevee', 'elsa', 'mew', 'pika', 'zard']],
    // is: the finish, every kind of foil at once
    ['is:foil', ['bolt', 'elsa', 'pika', 'zard'], 'holo, reverse holo and etched are all foil'],
    ['is:nonfoil', ['dragon', 'eevee', 'mew', 'sol']],
    ['not:foil', ['dragon', 'eevee', 'mew', 'sol']],
    ['is:etched', ['bolt']],
    ['is:reverse', ['pika']],
    ['is:1st', ['mew']],
    ['is:first', ['mew']],
    // is: the marks a copy carries
    ['is:trade', ['pika']],
    ['is:fav', ['dragon', 'zard'], 'a flag as text counts'],
    ['is:favorite', ['dragon', 'zard']],
    ['is:favourite', ['dragon', 'zard']],
    ['is:graded', ['zard']],
    ['not:graded', allBut('zard'), 'no grader is raw'],
    ['is:signed', ['mew']],
    ['is:altered', ['elsa']],
    ['is:misprint', ['bolt']],
    ['is:proxy', ['sol']],
    ['-is:proxy', allBut('sol')],
    ['is:unsorted', ['mew', 'sol']],
    ['is:filed', ['bolt', 'dragon', 'eevee', 'elsa', 'pika', 'zard']],
    ['not:unsorted', ['bolt', 'dragon', 'eevee', 'elsa', 'pika', 'zard']],
    // qty: copies in the stack; a row without stack_count is its own quantity
    ['qty:1', ['mew', 'sol', 'zard']],
    ['qty=2', ['dragon', 'eevee', 'elsa']],
    ['quantity>=3', ['bolt', 'pika']],
    ['qty>3', ['bolt']],
    ['qty<2', ['mew', 'sol', 'zard']],
    ['qty<=2', ['dragon', 'eevee', 'elsa', 'mew', 'sol', 'zard']],
    ['qty!=1', ['bolt', 'dragon', 'eevee', 'elsa', 'pika']],
    // paid: blank and 0 are no price paid, which never matches
    ['paid>2', ['eevee', 'elsa', 'zard']],
    ['paid>=2', ['eevee', 'elsa', 'pika', 'zard']],
    ['paid<2', ['bolt', 'sol']],
    ['paid<=2', ['bolt', 'pika', 'sol']],
    ['paid:5', ['elsa']],
    ['paid=1.1', ['bolt']],
    ['paid!=5', ['bolt', 'eevee', 'pika', 'sol', 'zard']],
    ['paid:0', [], '0 is no price paid'],
    ['-paid>0', ['dragon', 'mew'], 'how to find the copies without one'],
    // value: price_trend in any currency; unpriced never matches, a proxy is worth 0
    ['value>10', ['dragon', 'mew', 'zard']],
    ['value>=40', ['mew', 'zard']],
    ['value<3', ['bolt', 'sol']],
    ['value<=3', ['bolt', 'eevee', 'sol']],
    ['value:12', ['dragon']],
    ['value=0', ['sol'], 'a proxy'],
    ['value!=3.5', ['bolt', 'dragon', 'eevee', 'mew', 'sol', 'zard']],
    ['value>2', ['bolt', 'dragon', 'eevee', 'mew', 'pika', 'zard'], 'the euro-priced copy too'],
    ['usd>2', ['dragon', 'eevee', 'mew', 'pika', 'zard'], 'unlike usd:'],
    // gain: value less price paid, to the cent; needs both
    ['gain>0', ['bolt', 'pika']],
    ['gain>=0', ['bolt', 'eevee', 'pika']],
    ['gain<0', ['sol', 'zard']],
    ['gain<=0', ['eevee', 'sol', 'zard']],
    ['gain:0', ['eevee']],
    ['gain=1.2', ['bolt'], '2.30 - 1.10 in floating point'],
    ['gain!=0', ['bolt', 'pika', 'sol', 'zard']],
    ['gain<-10', ['zard']],
    ['gain>=-0.5', ['bolt', 'eevee', 'pika', 'sol']],
    // note: words in the notes
    ['note:league', ['pika']],
    ['notes:"by the"', ['mew']],
    ['note:SIGNED', ['mew']],
    ['note:"léague"', ['pika'], 'accents fold'],
    ['note!=league', allBut('pika')],
    ['note:xyz', []],
    // tag: a whole tag name, any case
    ['tag:grails', ['elsa', 'zard'], 'tags as an array or as JSON text'],
    ['tag:"to grade"', ['eevee', 'pika']],
    ['tag:"TRADE BAIT"', ['pika']],
    ['tag:trade', [], 'a tag is matched whole'],
    ['tag!=grails', allBut('elsa', 'zard')],
    ['-tag:grails', allBut('elsa', 'zard')],
    // box: words in the container's name
    ['box:binder', ['bolt', 'dragon', 'pika']],
    ['container:box', ['elsa', 'zard']],
    ['box:"deck box"', ['elsa']],
    ['box:unsorted', ['eevee'], 'a container of that name; is:unsorted finds the rest'],
    ['box!=binder', ['eevee', 'elsa', 'mew', 'sol', 'zard']],
    // added: an age, counted back from today (2026-03-31, UTC)
    ['added<1d', ['pika'], 'today'],
    ['added:0d', ['pika']],
    ['added<7d', ['pika']],
    ['added<1w', ['pika']],
    ['added<=7d', ['pika', 'sol']],
    ['added:7d', ['sol']],
    ['added<30d', ['pika', 'sol'], 'within the last 30 days'],
    ['added<30D', ['pika', 'sol']],
    ['added<=30d', ['pika', 'sol', 'zard']],
    ['added<1m', ['pika', 'sol', 'zard'], 'a month before March 31st is February 28th'],
    ['added<=1m', ['bolt', 'eevee', 'pika', 'sol', 'zard']],
    ['added=1m', ['bolt', 'eevee'], 'an offset instant counts on its UTC day'],
    ['added>1m', ['elsa', 'mew'], 'older than a month'],
    ['added>=1m', ['bolt', 'eevee', 'elsa', 'mew']],
    ['added!=1m', ['elsa', 'mew', 'pika', 'sol', 'zard'], 'a copy with no date never matches'],
    ['added<1y', ['bolt', 'eevee', 'mew', 'pika', 'sol', 'zard']],
    ['added>1y', ['elsa']],
    ['added<2y', ['bolt', 'eevee', 'elsa', 'mew', 'pika', 'sol', 'zard']],
    ['added<999999d', ['bolt', 'eevee', 'elsa', 'mew', 'pika', 'sol', 'zard'], 'further back than any date'],
    // added: a year, a month or a day stands for every day in it
    ['added:2026', ['bolt', 'eevee', 'pika', 'sol', 'zard']],
    ['added=2025', ['mew']],
    ['added:2026-03', ['pika', 'sol', 'zard']],
    ['added:2026-02-28', ['bolt', 'eevee']],
    ['added:2026/2/28', ['bolt', 'eevee'], 'slashes, no zero padding'],
    ['added>=2026-03-01', ['pika', 'sol', 'zard']],
    ['added>2026-03-01', ['pika', 'sol']],
    ['added<2026-03', ['bolt', 'eevee', 'elsa', 'mew'], 'before the month'],
    ['added<=2026-02', ['bolt', 'eevee', 'elsa', 'mew'], 'up to its end'],
    ['added<2025-07', ['elsa', 'mew']],
    ['added>2025', ['bolt', 'eevee', 'pika', 'sol', 'zard'], 'after the year'],
    ['added<2025', ['elsa']],
    ['added!=2026-03', ['bolt', 'eevee', 'elsa', 'mew']],
    ['added<=2024-12-31', ['elsa']],
    // with everything else
    ['is:foil cond>=lp -is:graded', ['pika']],
    ['(box:binder or is:unsorted) value>5', ['dragon', 'mew']],
    ['tag:grails or note:signed', ['elsa', 'mew', 'zard']],
    ['t:instant is:etched', ['bolt'], 'Magic keywords on the Magic rows'],
    ['t:artifact is:proxy', ['sol']],
    ['lang:ja cond:dmg', ['bolt']],
    ['"snow queen" is:altered', ['elsa']],
    ['dragon is:fav', ['dragon']],
    ['s:tst qty>=2 -is:foil', ['dragon', 'eevee']],
  ];
  for (const [q, want, why] of COPY_EXPECT) { assert.deepStrictEqual(copyIds(q), [...want].sort(), `${q}${why ? ` (${why})` : ''}`); checks++; }

  // Months and years count back by the calendar; weeks are seven days.
  const ON = (day) => ({ added_at: `${day} 12:00:00` });
  const at = (q, now, day) => compileFilter(q, { collection: true, now })(ON(day));
  assert.strictEqual(at('added:1y', Date.UTC(2028, 1, 29), '2027-02-28'), true, 'a year before a leap day');
  assert.strictEqual(at('added:1m', Date.UTC(2026, 4, 31), '2026-04-30'), true, 'a month before May 31st');
  assert.strictEqual(at('added:1m', Date.UTC(2026, 0, 15), '2025-12-15'), true, 'across a year');
  assert.strictEqual(at('added:2w', Date.UTC(2026, 2, 31), '2026-03-17'), true);
  assert.strictEqual(at('added:14d', Date.UTC(2026, 2, 1), '2026-02-15'), true, 'days across a month');
  assert.strictEqual(at('added<1d', Date.UTC(2026, 2, 31, 23, 59), '2026-03-31'), true, 'today is the UTC day');
  assert.strictEqual(at('added<1d', new Date(Date.UTC(2026, 2, 31)), '2026-03-31'), true, 'now as a Date');
  assert.strictEqual(compileFilter('added<1d', { collection: true })({ added_at: new Date().toISOString() }), true, 'now by default');
  assert.strictEqual(at('added<=2024-02', NOW, '2024-02-29'), true, 'a leap February ends on the 29th');
  checks += 9;

  // Outside the collection — the deck builder's search of your Magic cards — the
  // copy's own is: values stay unsupported: those rows carry none of the marks.
  // The finish ones every row has (foil, nonfoil, etched) work in both.
  for (const value of ['trade', 'fav', 'favorite', 'graded', 'signed', 'altered', 'misprint', 'proxy', 'unsorted', 'filed', 'reverse', '1st']) {
    assert.strictEqual(codeOf(() => compileFilter(`is:${value}`, { languages: LANGUAGES })), 'unsupportedValue', `is:${value} outside the collection`);
    checks++;
  }
  assert.deepStrictEqual(copyIds('is:etched', { languages: LANGUAGES }), ['bolt']);
  assert.deepStrictEqual(copyIds('is:foil', { languages: LANGUAGES }), ['bolt', 'elsa', 'pika', 'zard'], 'is:foil means the same in the deck builder');
  checks += 2;

  // ---- 9. What the collection's keywords cannot read is named, with its value.
  const COPY_ERRORS = [
    ['cond:mint', 'invalidCondition', { value: 'mint' }],
    ['cond>=excellent', 'invalidCondition', { value: 'excellent' }],
    ['condition:"like new"', 'invalidCondition', { value: 'like new' }],
    ['finish:gold', 'invalidFinish', { value: 'gold' }],
    ['print:"cold foil"', 'invalidFinish', { value: 'cold foil' }],
    ['qty>lots', 'invalidNumber', { term: 'qty>lots' }],
    ['paid<$5', 'invalidNumber', { term: 'paid<$5' }],
    ['value>=ten', 'invalidNumber', { term: 'value>=ten' }],
    ['gain>x', 'invalidNumber', { term: 'gain>x' }],
    ['added:yesterday', 'invalidDate', { value: 'yesterday' }],
    ['added<30', 'invalidDate', { value: '30' }],
    ['added<30x', 'invalidDate', { value: '30x' }],
    ['added:2026-13', 'invalidDate', { value: '2026-13' }],
    ['added:2026-00', 'invalidDate', { value: '2026-00' }],
    ['added:2026-02-30', 'invalidDate', { value: '2026-02-30' }],
    ['added:2025-02-29', 'invalidDate', { value: '2025-02-29' }],
    ['added:26-01-01', 'invalidDate', { value: '26-01-01' }],
    ['note>x', 'unsupportedComparator', { keyword: 'note', comparator: '>' }],
    ['tag<=x', 'unsupportedComparator', { keyword: 'tag', comparator: '<=' }],
    ['container>a', 'unsupportedComparator', { keyword: 'container', comparator: '>' }],
    ['finish>foil', 'unsupportedComparator', { keyword: 'finish', comparator: '>' }],
    ['note:/gift/', 'regexUnsupported', {}],
    ['is:holo', 'unsupportedValue', { term: 'is:holo' }],
    ['is:promo', 'unsupportedValue', { term: 'is:promo' }],
    ['is:constructor', 'unsupportedValue', { term: 'is:constructor' }],
    ['not:toString', 'unsupportedValue', { term: 'not:toString' }],
    ['pow>constructor', 'invalidNumber', { term: 'pow>constructor' }],
    ['otag:ramp', 'unsupportedKeyword', { keyword: 'otag:' }],
  ];
  for (const [q, code, params] of COPY_ERRORS) {
    let caught = null;
    try { compileFilter(q, inCollection); } catch (err) { caught = err; }
    assert.ok(caught instanceof QuerySyntaxError, `${q} must not compile`);
    assert.strictEqual(caught.code, code, `${q} -> ${code}`);
    assert.deepStrictEqual(caught.params, params, `${q} params`);
    checks++;
  }
  assert.strictEqual(compileFilter('added:2024-02-29', inCollection)(ON('2024-02-29')), true, 'a leap day is a date');
  assert.strictEqual(codeOf(() => parseQuery('cond:', { collection: true })), 'emptyValue');
  assert.strictEqual(codeOf(() => parseQuery('otaq:ramp', { collection: true })), 'unknownKeyword', 'an unknown keyword is unknown here too');
  const message = (q) => { try { compileFilter(q, inCollection); } catch (e) { return e.message; } return null; };
  assert.strictEqual(message('cond:mint'), '"mint" isn\'t a condition. Use nm, lp, mp, hp or dmg.');
  assert.strictEqual(message('finish:gold'), '"gold" isn\'t a finish. Use normal, foil, reverse, etched, 1st or promo.');
  assert.strictEqual(message('added:soon'), '"soon" isn\'t a date. Use one like 2026-01-31, 2026-01 or 2026, or an age like 30d, 6w, 3m or 1y.');
  checks += 6;

  // ---- 10. The conditions and finishes are the ones a copy can be stored with
  // (shared/copyAttributes.mjs), each nameable in full, conditions best first.
  const { CONDITIONS, PRINTINGS } = await import('../../shared/copyAttributes.mjs');
  CONDITIONS.forEach((condition, i) => {
    const named = (q) => CONDITIONS.filter(c => compileFilter(q, { collection: true })({ condition: c }));
    assert.deepStrictEqual(named(`cond:"${condition}"`), [condition], condition);
    assert.deepStrictEqual(named(`cond>"${condition}"`), CONDITIONS.slice(0, i), `better than ${condition}`);
    assert.deepStrictEqual(named(`cond<="${condition}"`), CONDITIONS.slice(i), `${condition} or worse`);
    checks += 3;
  });
  for (const printing of PRINTINGS) {
    assert.deepStrictEqual(PRINTINGS.filter(p => compileFilter(`finish:"${printing}"`, { collection: true })({ printing: p })), [printing], printing);
    checks++;
  }

  console.log(`scryfallquery.test.js: all ${checks} checks passed`);
}

main().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
