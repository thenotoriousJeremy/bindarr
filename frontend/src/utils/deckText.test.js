import assert from 'node:assert';
import { buildDeckExport, parseDeckLine, parseDeckList, pickDeckLineCard } from './deckText.js';

const cards = [
  { quantity: 4, name: 'Pikachu ex', set_id: 'svi', number: '63', supertype: 'Pokémon' },
  { quantity: 2, name: "Boss's Orders", set_id: 'pal', number: '172', supertype: 'Trainer' },
  { quantity: 6, name: 'Lightning Energy', set_id: 'sve', number: '4', supertype: 'Energy' },
];

const ptcgl = buildDeckExport(cards, 'ptcgl');
assert.ok(ptcgl.includes('Pokémon: 4'), 'ptcgl Pokémon count');
assert.ok(ptcgl.includes('Energy: 6'), 'ptcgl Energy count');
assert.ok(ptcgl.includes('4 Pikachu ex SVI 63'), 'ptcgl card line');
assert.ok(ptcgl.trim().endsWith('Total Cards: 12'), 'ptcgl total');

const mtga = buildDeckExport(cards, 'mtga');
assert.ok(mtga.startsWith('Deck\n'), 'mtga header');
assert.ok(mtga.includes('4 Pikachu ex (SVI) 63'), 'mtga card line');

assert.strictEqual(buildDeckExport(cards, 'plain').split('\n')[0], '4 Pikachu ex', 'plain line');

assert.deepStrictEqual(parseDeckLine('4 Pikachu ex SVI 63'), { qty: 4, name: 'Pikachu ex', set: 'SVI', number: '63' });
assert.deepStrictEqual(parseDeckLine('4 Lightning Bolt (2X2) 117'), { qty: 4, name: 'Lightning Bolt', set: '2X2', number: '117' });
assert.deepStrictEqual(parseDeckLine('2 Pikachu (SVI) #63'), { qty: 2, name: 'Pikachu', set: 'SVI', number: '63' });
assert.deepStrictEqual(parseDeckLine('4 Pikachu'), { qty: 4, name: 'Pikachu' });
assert.deepStrictEqual(parseDeckLine('1 Mewtwo GX'), { qty: 1, name: 'Mewtwo GX' }, 'trailing GX kept');
assert.deepStrictEqual(parseDeckLine('3 Pikachu V'), { qty: 3, name: 'Pikachu V' }, 'trailing V kept');
assert.strictEqual(parseDeckLine('not a card line'), null);

// Pokémon TCG Live and TCG Online, as they write a list (and Bindarr used to: SV03.5).
for (const [line, name, set, number] of [
  ['4 Charmander MEW 4', 'Charmander', 'MEW', '4'], ['1 Pikachu LOR TG05', 'Pikachu', 'LOR', 'TG05'], ['* 2 Tapu Koko PR-SM 31', 'Tapu Koko', 'PR-SM', '31'],
  ['8 Basic {R} Energy SVE 2', 'Basic Fire Energy', 'SVE', '2'], ['1 Charizard ex SV03.5 6', 'Charizard ex', 'SV03.5', '6'],
  ['1 Energy Removal 2 RS 80', 'Energy Removal 2', 'RS', '80'], ['4 Lightning Bolt M10 146', 'Lightning Bolt', 'M10', '146'],
]) assert.deepStrictEqual(parseDeckLine(line), { qty: Number(/\d+/.exec(line)[0]), name, set, number }, line);
assert.deepStrictEqual(parseDeckLine('2 Pikachu V 5'), { qty: 2, name: 'Pikachu V' }, 'one letter is no set');
assert.deepStrictEqual(parseDeckLine('- 2 Sol Ring'), { qty: 2, name: 'Sol Ring' }, 'a bulleted list');
// One Piece's and Gundam's deck apps leave no space after the count.
assert.deepStrictEqual(parseDeckLine('4xOP01-025'), { qty: 4, name: 'OP01-025' });
assert.deepStrictEqual(parseDeckLine('4x Xerneas'), { qty: 4, name: 'Xerneas' });
assert.strictEqual(parseDeckLine('4Xerneas'), null, 'an x that may be the name\'s is no count');

// Markers and set-prefixed numbers are parsed out of the name, never left on it:
// "Master Transmuter CON-31" and "Sol Ring 263 *F*" match no card.
assert.deepStrictEqual(parseDeckLine('1 Master Transmuter (PLST) CON-31'),
  { qty: 1, name: 'Master Transmuter', set: 'PLST', number: 'CON-31' });
assert.deepStrictEqual(parseDeckLine('1 Rescue, Pepper Potts (MSC) 755 *F*'),
  { qty: 1, name: 'Rescue, Pepper Potts', set: 'MSC', number: '755', foil: true });
assert.strictEqual(parseDeckLine('1 Sol Ring (C21) 263 *E*').foil, true, 'etched is a foil finish');
assert.deepStrictEqual(parseDeckLine('1 Blaze (POR) 118†'), { qty: 1, name: 'Blaze', set: 'POR', number: '118†' },
  "Scryfall's dagger is part of the number");
assert.deepStrictEqual(parseDeckLine('1 Mountain (7ED) 339★ *F*'),
  { qty: 1, name: 'Mountain', set: '7ED', number: '339★', foil: true });
for (const xmage of ['4 [M10:146] Lightning Bolt', '4 Lightning Bolt [M10:146]']) {
  assert.deepStrictEqual(parseDeckLine(xmage), { qty: 4, name: 'Lightning Bolt', set: 'M10', number: '146' }, xmage);
}
// TCGplayer's Mass Entry, which a copied buy list is too.
for (const [line, name, set, number] of [
  ['4 Lightning Bolt [M10] 146', 'Lightning Bolt', 'M10', '146'], ["2 Laur-Élie's Gift [FDN] 12", "Laur-Élie's Gift", 'FDN', '12'],
  ['1 Mewtwo GX [SLG] 39', 'Mewtwo GX', 'SLG', '39'], ['1 Lightning Bolt [M10]', 'Lightning Bolt', 'M10', undefined],
  // Archidekt's categories, and a part of the deck, are in such brackets too.
  ['1 Sol Ring [Ramp]', 'Sol Ring', undefined, undefined], ['1 Duress [SIDE]', 'Duress', undefined, undefined],
  ['1 Sol Ring (C21) 263 [EDH]', 'Sol Ring', 'C21', '263'],
]) {
  const read = parseDeckLine(line);
  assert.deepStrictEqual([read.name, read.set, read.number], [name, set, number], line);
}
assert.deepStrictEqual(parseDeckLine('1x Sol Ring (c21) 263 [Ramp] ^Have,#37d67a^'),
  { qty: 1, name: 'Sol Ring', set: 'C21', number: '263' }, 'Archidekt tags');
assert.deepStrictEqual(parseDeckLine('1 Foil (PCY) 34'), { qty: 1, name: 'Foil', set: 'PCY', number: '34' }, 'Foil is a card');
assert.strictEqual(parseDeckLine('1 Sol Ring (C21) 263 foil').foil, true, 'a finish word after a printing');
assert.strictEqual(parseDeckLine('1 B.F.M. (Big Furry Monster) (UGL) 28').name, 'B.F.M. (Big Furry Monster)');
assert.strictEqual(parseDeckLine(`1 ${' '.repeat(100000)}(`), null, 'a wall of text is not a card line');
for (const line of ['1 Steel Hellkite (FDN) 681', '10 Island (ORI) 259', '1 Master Transmuter (PLST) CON-31',
  "1 An Offer You Can't Refuse (FIC) 267", '1 Rescue, Pepper Potts (MSC) 755 *F*']) {
  assert.doesNotMatch(parseDeckLine(line).name, /\d|\*/, `a token stayed on the name: ${line}`);
}

// The search behind a deck import matches names by substring: the exact name
// wins over the first hit, and the printing the line names wins over both.
const hits = [
  { id: 'sanctuary', name: 'Island Sanctuary', set_id: 'm10', number: '15' },
  { id: 'island-ori', name: 'Island', set_id: 'ori', number: '259' },
  { id: 'island-m10', name: 'Island', set_id: 'm10', number: '234' },
];
assert.strictEqual(pickDeckLineCard(hits, parseDeckLine('4 Island')).id, 'island-ori');
assert.strictEqual(pickDeckLineCard(hits, parseDeckLine('4 Island (M10) 234')).id, 'island-m10');
assert.strictEqual(pickDeckLineCard(hits, parseDeckLine('4 Island (KTK) 1')).id, 'island-ori', 'an unowned printing falls back');
assert.strictEqual(pickDeckLineCard([], parseDeckLine('4 Island')), null);

// Riftbound, as Piltover Archive writes a list: a comma where the catalogue has a
// hyphen, and section headings naming the board.
const piltover = parseDeckList([
  'Legend:', '1 Vex, Gloomist', '', 'Champion:', '1 Pyke, Returned', '', 'MainDeck:', '2 Evelynn, Entrancing', '',
  'Battlefields:', '1 Zaun Warrens', '', 'Runes:', '6 Fury Rune', '', 'Sideboard:', '1 Evelynn, Entrancing',
].join('\n'));
assert.deepStrictEqual(piltover.map(l => [l.name, l.board]), [
  ['Vex, Gloomist', 'main'], ['Pyke, Returned', 'main'], ['Evelynn, Entrancing', 'main'],
  ['Zaun Warrens', 'main'], ['Fury Rune', 'main'], ['Evelynn, Entrancing', 'side'],
]);
const vex = [
  { id: 'alt', name: 'Vex - Gloomist (Alternate Art)' },
  { id: 'other', name: 'Vex - Gloomist Disciple' },
  { id: 'plain', name: 'Vex - Gloomist' },
];
assert.strictEqual(pickDeckLineCard(vex, piltover[0], 'riftbound').id, 'plain');
assert.strictEqual(pickDeckLineCard(vex.slice(0, 2), piltover[0], 'riftbound').id, 'alt', 'only a suffixed printing is owned');
assert.strictEqual(pickDeckLineCard([{ id: 'comma', name: 'Vex, Gloomist' }], { name: 'Vex - Gloomist' }, 'riftbound').id, 'comma');
// A Magic comma is part of the name: no other spelling of it is the same card.
const atraxa = [{ id: 'first', name: 'Atraxa - Praetors\' Voice' }, { id: 'real', name: "Atraxa, Praetors' Voice" }];
assert.strictEqual(pickDeckLineCard(atraxa, { name: "Atraxa, Praetors' Voice" }, 'mtg').id, 'real');

console.log('deckText self-check passed');

// buylist: only shortfall vs owned, TCGplayer mass-entry lines
const bl = buildDeckExport([
  { quantity: 4, name: 'Pikachu ex', owned_qty: 1 },
  { quantity: 2, name: 'Ultra Ball', owned_qty: 2 },
  { quantity: 3, name: 'Iono', owned_qty: 0 },
], 'buylist');
assert.strictEqual(bl, '3 Pikachu ex\n3 Iono', 'buylist shortfall lines');
// A card in both boards wants all its copies, against the copies owned once.
assert.strictEqual(buildDeckExport([
  { id: 'bolt', quantity: 3, name: 'Lightning Bolt', owned_qty: 2, board: 'main' },
  { id: 'bolt', quantity: 1, name: 'Lightning Bolt', owned_qty: 2, board: 'side' },
], 'buylist'), '2 Lightning Bolt');

console.log('deckText buylist check passed');

// #200: the sideboard is written as its own section, and every export reads back
// as the deck it came from, board by board.
const deck = [
  { id: 'krenko', quantity: 1, name: 'Krenko, Mob Boss', set_id: 'ddt', number: '52', supertype: 'MTG', board: 'main', is_commander: 1 },
  { id: 'bolt', quantity: 3, name: 'Lightning Bolt', set_id: '2x2', number: '117', supertype: 'MTG', board: 'main' },
  { id: 'bolt', quantity: 1, name: 'Lightning Bolt', set_id: '2x2', number: '117', supertype: 'MTG', board: 'side' },
  { id: 'pyro', quantity: 2, name: 'Pyroblast', set_id: 'ice', number: '213', supertype: 'MTG', board: 'side' },
];
const arena = buildDeckExport(deck, 'mtga');
assert.strictEqual(arena, [
  'Commander', '1 Krenko, Mob Boss (DDT) 52', '',
  'Deck', '3 Lightning Bolt (2X2) 117', '',
  'Sideboard', '1 Lightning Bolt (2X2) 117', '2 Pyroblast (ICE) 213',
].join('\n'));
assert.ok(!buildDeckExport(deck, 'mtga', { commanders: false }).includes('Commander'), 'no command zone, no Commander section');
assert.strictEqual(buildDeckExport(deck, 'plain'), '1 Krenko, Mob Boss\n3 Lightning Bolt\n\nSideboard\n1 Lightning Bolt\n2 Pyroblast');
assert.ok(buildDeckExport(deck, 'ptcgl').includes('Sideboard: 3\n1 Lightning Bolt 2X2 117'), 'Pokémon TCG Live: a Sideboard group');
assert.ok(buildDeckExport(deck, 'ptcgl').trim().endsWith('Total Cards: 4'), 'the total is the main deck');

const read = (text) => parseDeckList(text).map(l => [l.qty, l.name, l.board, l.commander]);
const written = (cards, format) => cards.map(c => [c.quantity, c.name, c.board, format === 'mtga' && !!c.is_commander]);
for (const format of ['mtga', 'plain']) {
  assert.deepStrictEqual(read(buildDeckExport(deck, format)), written(deck, format), `${format} reads back as the same deck`);
}
// Pokémon TCG Live's line reads a letters-only set code (it is Pokémon's format).
const pokemonDeck = [
  { id: 'pika', quantity: 4, name: 'Pikachu ex', set_id: 'svi', number: '63', supertype: 'Pokémon', board: 'main' },
  { id: 'iono', quantity: 2, name: 'Iono', set_id: 'pal', number: '185', supertype: 'Trainer', board: 'main' },
  { id: 'boss', quantity: 1, name: "Boss's Orders", set_id: 'pal', number: '172', supertype: 'Trainer', board: 'side' },
];
assert.deepStrictEqual(read(buildDeckExport(pokemonDeck, 'ptcgl')), written(pokemonDeck, 'ptcgl'), 'ptcgl reads back as the same deck');
// The code printed on the card, not TCGdex's id for the set, and the number without its zeros.
const live = buildDeckExport([
  { quantity: 4, name: 'Charmander', set_id: 'sv03.5', ptcgo_code: 'MEW', number: '004', supertype: 'Pokémon' },
  { quantity: 1, name: 'Pikachu', set_id: 'swsh11tg', ptcgo_code: 'LOR:TG', number: 'TG05', supertype: 'Pokémon' },
], 'ptcgl');
assert.ok(live.includes('4 Charmander MEW 4\n1 Pikachu LOR TG05\n'), live);

// Every way a list marks its sideboard, and a list with none.
for (const [form, text] of [
  ['//SIDEBOARD', '4 Lightning Bolt\n//SIDEBOARD\n2 Pyroblast'],
  ['// Sideboard', '4 Lightning Bolt\n// Sideboard\n2 Pyroblast'],
  ['[SIDEBOARD]', '4 Lightning Bolt\n[SIDEBOARD]\n2 Pyroblast'],
  ['SIDEBOARD:', '4 Lightning Bolt\nSIDEBOARD:\n2 Pyroblast'],
  ['Arena', 'Deck\n4 Lightning Bolt\n\nSideboard\n2 Pyroblast'],
  ['SB:', '4 Lightning Bolt\nSB: 2 Pyroblast'],
]) {
  assert.deepStrictEqual(read(text), [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'side', false]], form);
}
assert.deepStrictEqual(read('4 Lightning Bolt\n\n2 Pyroblast'), [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'main', false]],
  'a blank line alone is no sideboard');
// Arena's Commander and Companion, and a Maybeboard nobody plays.
assert.deepStrictEqual(read('Companion\n1 Lurrus of the Dream-Den\n\nCommander\n1 Kenrith\n\nDeck\n1 Sol Ring\n\nMaybeboard\n1 Opt'), [
  [1, 'Lurrus of the Dream-Den', 'side', false], [1, 'Kenrith', 'main', true], [1, 'Sol Ring', 'main', false], [1, 'Opt', null, false],
]);

console.log('deckText sideboard check passed');
