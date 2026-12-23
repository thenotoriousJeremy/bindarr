// Reading other apps' CSV exports (utils/csvMappers): the RFC 4180 reader, which
// app a file comes from by its header row, what each app's columns and words mean,
// and a column mapping for a file no app is known by.
//
// The fixtures in fixtures/csv carry each app's export header row as the app
// writes it (the presets in csvMappers say where each was checked), with card rows
// of our own. No database and no network. Run: `node test/importformats.test.js`
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Nothing here opens the database, but nothing may open the dev one by accident.
process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-importformats-${process.pid}.db`);

const {
  readCsv, parseCsvRecords, parseCsvImport, parseThirdPartyCSV, detectPreset, readMapping,
  conditionFrom, printingFrom, languageFrom, flagFrom, tagsFrom, gameFrom, parseManaboxText, parseDecklistLine, PRESETS,
} = require('../src/utils/csvMappers');
const games = require('../src/utils/games');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'csv', name), 'utf8');
const brief = (item) => ({
  game: item.game, name: item.name, set_code: item.set_code, set_name: item.set_name, number: item.collector_number,
  quantity: item.quantity, trade: item.trade_quantity, printing: item.printing, condition: item.condition,
  language: item.language, price: item.purchase_price, tags: item.tags,
  flags: ['is_trade', 'signed', 'altered', 'misprint', 'proxy'].filter(f => item[f]),
});

function testReader() {
  // Escaped quotes and line breaks inside a quoted cell (RFC 4180 2.6, 2.7): the
  // old reader split the note at its line break and kept "" as two quote marks.
  assert.deepStrictEqual(parseCsvRecords('a,b,c\r\n"He said ""hi""","line one\nline two",3\r\n"x,y",,"z"\n'), [
    ['a', 'b', 'c'],
    ['He said "hi"', 'line one\nline two', '3'],
    ['x,y', '', 'z'],
  ]);
  assert.deepStrictEqual(parseCsvRecords('a,b\r1,2\r\r\n\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']],
    'a lone CR ends a record, and blank lines are no records');
  assert.deepStrictEqual(parseCsvRecords('5" binder,x'), [['5" binder', 'x']], 'a quote inside an unquoted cell is text');
  assert.deepStrictEqual(parseCsvRecords('a,"b\nc'), [['a', 'b\nc']], 'an unclosed quote runs to the end, not off the row');
  assert.deepStrictEqual(parseCsvRecords('  "padded"  , plain '), [['padded', 'plain']], 'cells are trimmed, as before');

  const sheet = readCsv('﻿"sep=;"\r\nName;Set;Number\r\nSol Ring;C21;263\r\nShort;C21\r\n');
  assert.deepStrictEqual(sheet.headers, ['Name', 'Set', 'Number'], "the BOM and Excel's sep= line are not the header");
  assert.deepStrictEqual(sheet.rows, [
    { row: 2, cells: { Name: 'Sol Ring', Set: 'C21', Number: '263' } },
    { row: 3, cells: { Name: 'Short', Set: 'C21', Number: '' } },
  ], 'a short row is padded, not dropped; `row` is the line a spreadsheet shows');
  assert.strictEqual(readCsv('Name;Set;Number\nSol Ring;C21;263').delimiter, ';', 'a semicolon file needs no hint');
  assert.strictEqual(readCsv('Name\tSet\nSol Ring\tC21').delimiter, '\t');
  assert.strictEqual(readCsv('"Name, in full";Set\nx;y').delimiter, ';', 'commas inside quotes are not counted');
  assert.deepStrictEqual(readCsv('Name,Name,,Set\na,b,c,d').headers, ['Name', 'Name (2)', 'Column 3', 'Set'],
    'no column hides another');
  console.log('PASS: the CSV reader');
}

function testPresets() {
  const mox = parseCsvImport(fixture('moxfield.csv'));
  assert.strictEqual(mox.preset, 'moxfield');
  assert.deepStrictEqual(mox.items.slice(0, 4).map(brief), [
    { game: 'mtg', name: 'Demonic Tutor', set_code: 'cmm', set_name: undefined, number: '509', quantity: 1, trade: 1, printing: 'Etched', condition: 'Near Mint', language: 'English', price: 40, tags: [], flags: [] },
    { game: 'mtg', name: 'Sol Ring', set_code: 'c21', set_name: undefined, number: '263', quantity: 3, trade: 2, printing: 'Holofoil', condition: 'Lightly Played', language: 'English', price: 1.1, tags: ['Ramp', 'Commander staples'], flags: [] },
    { game: 'mtg', name: 'Lightning Bolt', set_code: '2xm', set_name: undefined, number: '117', quantity: 2, trade: 0, printing: 'Normal', condition: 'Moderately Played', language: 'Japanese', price: null, tags: [], flags: ['altered'] },
    { game: 'mtg', name: 'Rescue, Pepper Potts', set_code: 'msc', set_name: undefined, number: '755', quantity: 1, trade: 0, printing: 'Normal', condition: 'Heavily Played', language: 'Chinese (Traditional)', price: 0.35, tags: [], flags: ['proxy'] },
  ], "Moxfield: Edition is the code, Foil etched is Etched, its Played is Moderately Played");

  const arch = parseCsvImport(fixture('archidekt.csv'));
  assert.strictEqual(arch.preset, 'archidekt');
  assert.strictEqual(arch.items[0].card_id, 'mtg-77777777-8888-9999-aaaa-bbbbbbbbbbbb', 'the Scryfall ID names the printing');
  assert.strictEqual(arch.items[0].added_at, '2026-05-15');
  assert.deepStrictEqual(arch.items.map(i => [i.printing, i.condition, i.language, i.set_code, i.set_name]), [
    ['Etched', 'Near Mint', 'English', 'cmm', 'Commander Masters'],
    ['Holofoil', 'Lightly Played', 'Japanese', 'c21', 'Commander 2021'],
    ['Normal', 'Damaged', 'Chinese (Simplified)', '2xm', 'Double Masters 2022'],
    ['Normal', 'Moderately Played', 'Chinese (Traditional)', 'msc', 'Marvel Super Heroes Commander'],
  ], "Archidekt: Finish, NM..D, and its JP/CS/CT languages");
  assert.deepStrictEqual(arch.items[1].tags, ['Ramp', 'Staples']);

  const box = parseCsvImport(fixture('deckbox.csv'));
  assert.strictEqual(box.preset, 'deckbox');
  assert.deepStrictEqual(box.items.map(brief), [
    { game: 'mtg', name: 'Sol Ring', set_code: 'c21', set_name: 'Commander 2021', number: '263', quantity: 4, trade: 2, printing: 'Normal', condition: 'Lightly Played', language: 'German', price: null, tags: ['Ramp', 'EDH'], flags: ['signed', 'altered'] },
    { game: 'mtg', name: 'Lightning Bolt', set_code: '1e', set_name: 'Limited Edition Alpha', number: '161', quantity: 1, trade: 0, printing: 'Holofoil', condition: 'Damaged', language: 'English', price: null, tags: [], flags: ['misprint'] },
    { game: 'mtg', name: 'Black Lotus', set_code: '1e', set_name: 'Limited Edition Alpha', number: '232', quantity: 1, trade: 0, printing: 'Normal', condition: 'Near Mint', language: 'English', price: null, tags: [], flags: ['proxy'] },
    { game: 'mtg', name: 'Demonic Tutor', set_code: 'cmm', set_name: 'Commander Masters', number: '509', quantity: 1, trade: 1, printing: 'Normal', condition: 'Moderately Played', language: 'English', price: null, tags: [], flags: [] },
  ], 'Deckbox: Edition is the set name, Poor is Damaged, Proxy is a condition, My Price is not a price paid');
  const old = parseCsvImport(fixture('deckbox-old.csv'));
  assert.strictEqual(old.preset, 'deckbox', 'the older export, without Edition Code');
  assert.deepStrictEqual(old.items.map(i => [i.set_code, i.set_name, i.condition, i.printing]), [
    [undefined, 'Commander 2021', 'Near Mint', 'Holofoil'],
    [undefined, 'Limited Edition Alpha', 'Near Mint', 'Normal'],
  ], 'a set name only (resolved by name; see importpreview.test.js)');

  const sphere = parseCsvImport(fixture('cardsphere-haves.csv'));
  assert.strictEqual(sphere.preset, 'cardsphere');
  assert.deepStrictEqual(sphere.items.map(brief), [
    { game: 'mtg', name: 'Burgeoning', set_code: 'SPG', set_name: 'Special Guests - Edge of Eternities', number: '126', quantity: 2, trade: 2, printing: 'Holofoil', condition: 'Near Mint', language: 'English', price: null, tags: [], flags: ['is_trade'] },
    { game: 'mtg', name: 'Sol Ring', set_code: 'C21', set_name: 'Commander 2021', number: '263', quantity: 1, trade: 1, printing: 'Normal', condition: 'Lightly Played', language: 'English', price: null, tags: [], flags: ['is_trade'] },
  ], 'CardSphere haves: Tradelist Count is how many, all for trade, F/N finishes, SP is Lightly Played');
  assert.strictEqual(sphere.items[0].card_id, 'mtg-a53c6a0e-9bbc-4a7b-8059-bc20806823d9');

  const stats = parseCsvImport(fixture('deckstats.csv'));
  assert.strictEqual(stats.preset, 'deckstats');
  assert.deepStrictEqual(stats.items.map(i => [i.name, i.quantity, i.printing, i.set_code, i.collector_number, i.language, i.signed, i.notes, i.added_at]), [
    ['Allied Assault', 3, 'Holofoil', 'ZNR', '1', 'English', false, undefined, undefined],
    ['Sol Ring', 1, 'Normal', 'C21', '263', 'German', true, 'From the 2021 precon', '2022-07-30'],
  ], 'DeckStats: amount, is_foil, is_signed, comment and added');

  const tapped = parseCsvImport(fixture('tappedout.csv'));
  assert.strictEqual(tapped.preset, 'tappedout');
  assert.deepStrictEqual(tapped.items.map(i => [i.name, i.quantity, i.set_code, i.collector_number, i.printing, i.condition, i.language, i.signed, i.altered]), [
    ["Abdel Adrian, Gorion's Ward", 11, 'CLB', '2', 'Normal', 'Near Mint', 'English', false, false],
    ['Sol Ring', 1, 'C21', '263', 'Holofoil', 'Lightly Played', 'English', true, false],
  ], 'TappedOut: Set Number is the collector number, "-" is no');

  // Dreamborn's lines end in CRLF.
  const dream = parseCsvImport(fixture('dreamborn.csv').replace(/\r?\n/g, '\r\n'));
  assert.strictEqual(dream.preset, 'dreamborn');
  assert.deepStrictEqual(dream.items.map(i => [i.game, i.set_code, i.collector_number, i.printing, i.quantity]), [
    ['lorcana', '1', '1', 'Normal', 2],
    ['lorcana', '1', '1', 'Holofoil', 1],
    ['lorcana', '1', '4', 'Normal', 1],
    ['lorcana', '1', '99', 'Normal', 1],
    ['lorcana', '13', '1', 'Normal', 0],
    ['lorcana', '13', '1', 'Holofoil', 0],
  ], 'Dreamborn: Lorcana, its set numbers unpadded, Variant normal/foil, unowned cards at 0');

  assert.strictEqual(parseCsvImport(fixture('manabox.csv')).preset, 'manabox');
  const shield = parseCsvImport(fixture('dragonshield-mtg.csv'));
  assert.strictEqual(shield.preset, 'dragonshield');
  assert.deepStrictEqual(shield.items.slice(0, 3).map(i => [i.trade_quantity, i.added_at, i.printing]), [
    [0, '2024-06-14', 'Normal'], [0, '2024-01-02', 'Holofoil'], [1, '2023-11-20', 'Etched'],
  ], "Dragon Shield: Trade Quantity, and Date Bought as the date the copy came in");
  assert.strictEqual(parseCsvImport(fixture('tcgplayer.csv')).preset, 'tcgplayer');

  // TCG Collector's export could not be checked, so it is never detected; picked by
  // hand, its columns are read by their usual names, as Pokémon.
  const tcgc = parseCsvImport('Card Name,Set Name,Card Number,Variant,Quantity,Condition\nPikachu,Base Set,58/102,Reverse Holo,2,Near Mint', { preset: 'tcgcollector' });
  assert.strictEqual(tcgc.detected, null);
  assert.strictEqual(tcgc.preset, 'tcgcollector');
  assert.deepStrictEqual(tcgc.items.map(i => [i.game, i.name, i.set_name, i.collector_number, i.printing, i.quantity]), [
    ['pokemon', 'Pikachu', 'Base Set', '58/102', 'Reverse Holofoil', 2],
  ]);

  // Bindarr's own export is its own preset; a header row nobody wrote is none.
  assert.strictEqual(detectPreset(['Card ID', 'Game', 'Name', 'Set Name', 'Set ID', 'Card Number']).id, 'bindarr');
  assert.strictEqual(detectPreset(['Name', 'Set', 'Number', 'Quantity']), null);
  // A preset named in `format` is used whatever the header says (older clients).
  assert.strictEqual(parseThirdPartyCSV([{ Name: 'Sol Ring', Set: 'C21', Number: '263' }], 'dragonshield')[0].game, 'mtg');
  // A single-game app's rows are its game, whatever game the request names; a
  // TCGplayer row (every game) takes the request's.
  assert.strictEqual(parseCsvImport(fixture('moxfield.csv'), { game: 'pokemon' }).items[0].game, 'mtg');
  assert.strictEqual(parseCsvImport('Simple Name,Product ID,Set Code,Card Number\nAriel,1,1,1', { game: 'lorcana' }).items[0].game, 'lorcana');
  for (const [id, preset] of Object.entries(PRESETS)) assert.strictEqual(preset.id, id);
  console.log('PASS: each app is known by its header row and read in its own words');
}

function testMapping() {
  const text = 'Karte,Set-Nr,Nummer,Anzahl,Ausführung,Zustand,Sprache,Bezahlt,Datum,Notiz,Etiketten,Spiel,Set\n'
    + 'Ariel - On Human Legs,1,1,2,Foil,LP,de,"1,50",2024-03-09,Signed at a con,"Trade; Deck",Lorcana,ignored\n';
  const unknown = parseCsvImport(text);
  assert.strictEqual(unknown.needsMapping, true, 'no column tells the cards apart by any name the app knows');
  assert.strictEqual(unknown.detected, null);
  assert.deepStrictEqual(unknown.samples[0].Karte, 'Ariel - On Human Legs', 'the first rows come back as examples');

  const mapping = {
    name: 'Karte', set_code: 'Set-Nr', number: 'Nummer', quantity: 'Anzahl', finish: 'Ausführung', condition: 'Zustand',
    language: 'Sprache', purchase_price: 'Bezahlt', added_at: 'Datum', notes: 'Notiz', tags: 'Etiketten', game: 'Spiel',
  };
  const mapped = parseCsvImport(text, { mapping });
  assert.strictEqual(mapped.preset, 'mapped');
  assert.strictEqual(mapped.needsMapping, false);
  const [item] = mapped.items;
  assert.deepStrictEqual(brief(item), {
    game: 'lorcana', name: 'Ariel - On Human Legs', set_code: '1', set_name: undefined, number: '1', quantity: 2, trade: 0,
    printing: 'Holofoil', condition: 'Lightly Played', language: 'German', price: 1.5, tags: ['Trade', 'Deck'], flags: [],
  }, 'every mapped column is read, and only those (the unmapped "Set" is not)');
  assert.strictEqual(item.notes, 'Signed at a con');
  assert.strictEqual(item.added_at, '2024-03-09');
  assert.strictEqual(item.raw.Karte, 'Ariel - On Human Legs', 'the row as the file had it, for the unmatched download');
  // The request's game for rows without a Game column.
  const { game, ...noGame } = mapping;
  assert.strictEqual(game, 'Spiel');
  assert.strictEqual(parseCsvImport(text, { mapping: noGame, game: 'mtg' }).items[0].game, 'mtg');

  const headers = ['A', 'B', 'C'];
  assert.strictEqual(readMapping({ number: 'A' }, headers).code, 'import_mapping_incomplete', 'a number needs its set');
  assert.strictEqual(readMapping({ quantity: 'A' }, headers).code, 'import_mapping_incomplete', 'nothing names the card');
  assert.deepStrictEqual(readMapping({ name: 'A' }, headers), { value: { name: 'A' } }, 'a name alone is looked up by name (#193)');
  assert.strictEqual(readMapping({ set_name: 'A', number: 'Z' }, headers).code, 'import_mapping_invalid', 'a column the file lacks');
  assert.strictEqual(readMapping({ set_code: 'A', number: 'B', price: 'C' }, headers).code, 'import_mapping_invalid', 'a field nobody maps');
  assert.strictEqual(readMapping(['A'], headers).code, 'import_mapping_invalid');
  assert.deepStrictEqual(readMapping({ set_name: 'A', number: 'B', name: '' }, headers).value, { set_name: 'A', number: 'B' },
    'a field left blank is not mapped');
  console.log('PASS: a column mapping reads a file no app is known by');
}

function testValues() {
  // Grades: each app's words, and the scale they are on.
  assert.strictEqual(conditionFrom('Good (Lightly Played)').condition, 'Lightly Played');
  assert.strictEqual(conditionFrom('Played').condition, 'Heavily Played', "Cardmarket's Played (ManaBox, Dragon Shield)");
  assert.strictEqual(conditionFrom('Played', PRESETS.moxfield.conditions).condition, 'Moderately Played', "TCGplayer's (Moxfield, Deckbox)");
  for (const [text, condition] of [['D', 'Damaged'], ['DM', 'Damaged'], ['SP', 'Lightly Played'], ['EX', 'Near Mint'], ['nonsense', 'Near Mint']]) {
    assert.strictEqual(conditionFrom(text).condition, condition, text);
  }
  // Finishes.
  for (const [text, printing] of [
    ['etched', 'Etched'], ['Foil Etched', 'Etched'], ['Reverse Holo', 'Reverse Holofoil'], ['Poke Ball Reverse Holo', 'Reverse Holofoil'],
    ['1st Edition Holofoil', '1st Edition'], ['Unlimited Holofoil', 'Holofoil'], ['Holo', 'Holofoil'], ['F', 'Holofoil'], ['N', 'Normal'],
    ['-', 'Normal'], ['nonfoil', 'Normal'], ['Showcase', null], ['x', 'Holofoil'], ['Sí', 'Holofoil'], ['WAHR', 'Holofoil'], ['nein', null],
  ]) assert.strictEqual(printingFrom(text), printing, text);
  // Languages.
  for (const [text, name] of [
    ['zh_CN', 'Chinese (Simplified)'], ['zh_TW', 'Chinese (Traditional)'], ['Chinese', 'Chinese (Simplified)'], ['Traditional Chinese', 'Chinese (Traditional)'],
    ['JP', 'Japanese'], ['KR', 'Korean'], ['pt-BR', 'Portuguese'], ['Deutsch', 'German'], ['', 'English'], ['Klingon', 'English'],
  ]) assert.strictEqual(languageFrom(text), name, text);
  assert.strictEqual(languageFrom('CS'), 'English', "CS is Archidekt's Chinese only in an Archidekt file");
  assert.strictEqual(languageFrom('CS', PRESETS.archidekt.languages), 'Chinese (Simplified)');
  // Flags.
  for (const text of ['True', 'yes', '1', 'x', 'signed', 'Yes']) assert.strictEqual(flagFrom(text), true, text);
  for (const text of ['False', 'no', '0', '-', '', undefined, null]) assert.strictEqual(flagFrom(text), false, String(text));
  // Tags: commas, or semicolons when the cell has any; names as GET /collection lists them.
  assert.deepStrictEqual(tagsFrom('Ramp, EDH,ramp'), ['Ramp', 'EDH'], 'the same name twice is one tag');
  assert.deepStrictEqual(tagsFrom('Red, White; Blue'), ['Red, White', 'Blue']);
  assert.deepStrictEqual(tagsFrom([{ id: 3, name: 'Cube' }, 'Trade']), ['Cube', 'Trade']);
  assert.strictEqual(tagsFrom('x'.repeat(60))[0].length, 40, 'cut to the 40 characters a tag may have');
  // Games, by any of their names.
  for (const g of games.GAMES) assert.strictEqual(gameFrom(g.label), g.value, g.label);
  assert.strictEqual(gameFrom('Magic'), 'mtg');
  assert.strictEqual(gameFrom('fabulous'), null, 'a short name only counts whole');
  console.log('PASS: grades, finishes, languages, flags, tags and games');
}

function testDecklist() {
  assert.strictEqual(parseDecklistLine('1 Sol Ring (C21) 263 *E*').etched, true);
  assert.strictEqual(parseDecklistLine('1 Sol Ring (C21) 263 etched').etched, true);
  assert.strictEqual('etched' in parseDecklistLine('1 Sol Ring (C21) 263 *F*'), false, 'only an etched line says so');
  const items = parseManaboxText('1 Sol Ring (C21) 263 *E*\n2 Sol Ring (C21) 263 *F*\n1 Sol Ring (C21) 263', { lines: true });
  assert.deepStrictEqual(items.map(i => [i.printing, i.quantity, i.row]), [['Etched', 1, 1], ['Holofoil', 2, 2], ['Normal', 1, 3]],
    'etched, foil and plain copies of one printing stay apart, each with its first line');
  assert.strictEqual('row' in parseManaboxText('1 Sol Ring (C21) 263')[0], false, 'line numbers only when asked for');
  console.log('PASS: decklist lines keep etched copies apart');
}

try {
  testReader();
  testPresets();
  testMapping();
  testValues();
  testDecklist();
  console.log('PASS: importformats.test.js');
} finally {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* never created */ }
  }
}
