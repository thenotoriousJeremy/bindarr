import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_APPS, IMPORT_APPS, appName, cardsIn, cleanMapping, formatOfText, gamesOf, guessesFor, importBody, importChoices, importFormatFor,
  leftOut, leftOutFile, lineOf, looksForeign, mappingComplete, namesNoGame, readFileText, standing, tally,
} from './collectionImport.js';

test('the extension picks the import format', () => {
  assert.equal(importFormatFor('collection.json'), 'json');
  assert.equal(importFormatFor('Deck.TXT', '1 Sol Ring (C21) 263'), 'manabox');
  assert.equal(importFormatFor('tcgplayer.csv'), 'csv');
  // A spreadsheet saved as CSV, or no extension at all: the CSV mappers sort it out.
  assert.equal(importFormatFor('cards'), 'csv');
  assert.equal(importFormatFor(undefined), 'csv');
  assert.equal(importFormatFor('cards.txt', 'Name\tSet\tNumber\nSol Ring\tC21\t263'), 'csv', 'a spreadsheet saved as text');
});

test('pasted text is told apart by its first line', () => {
  assert.equal(formatOfText('{"cards": []}'), 'json');
  assert.equal(formatOfText('  [\n {"name": "Sol Ring"}]'), 'json');
  assert.equal(formatOfText('Name,Set,Number\nSol Ring,C21,263'), 'csv');
  assert.equal(formatOfText('Name\tSet\tNumber'), 'csv');
  assert.equal(formatOfText('1 Sol Ring (C21) 263\n4 Lightning Bolt (2X2) 117'), 'manabox');
  assert.equal(formatOfText('4x Kozilek, the Great Distortion, foil'), 'manabox', 'a count first is a list, commas or not');
  assert.equal(formatOfText('Atraxa, Praetors\' Voice'), 'manabox', 'one comma belongs to a name');
  assert.equal(formatOfText('Charizard ex'), 'manabox');
  assert.equal(formatOfText(''), 'manabox');
});

test('a file is read in the encoding it was saved in, and one that is no text is refused', async () => {
  const text = 'Name\nJuzám Djinn';
  const file = (bytes) => ({ arrayBuffer: async () => Uint8Array.from(bytes).buffer });
  const wide = [...text].flatMap(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);
  assert.equal(await readFileText(file(new TextEncoder().encode(text))), text);
  assert.equal(await readFileText(file([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode(text)])), text, 'without its byte order mark');
  assert.equal(await readFileText(file([0xFF, 0xFE, ...wide])), text, "Excel's Unicode text");
  assert.equal(await readFileText(file([...text].map(c => c.charCodeAt(0)))), text, "Windows' own encoding");
  await assert.rejects(readFileText(file([0x50, 0x4B, 3, 4, 0, 0])), (err) => err.notText === true, 'a spreadsheet itself');
});

test('the request says how the list is read, and of which game it is where it does not say', () => {
  const file = { name: 'x.csv', format: 'csv', data: 'a,b' };
  assert.deepEqual(importBody({ ...file, preset: '', mapping: null, game: '' }, { preview: true }), { format: 'csv', data: 'a,b', preview: true });
  assert.deepEqual(importBody({ ...file, preset: 'deckbox', mapping: null, game: 'mtg' }), { format: 'csv', data: 'a,b', preset: 'deckbox', game: 'mtg' });
  const mapping = { set_code: 'Set', number: 'Number' };
  assert.deepEqual(importBody({ ...file, preset: 'deckbox', mapping, game: 'lorcana' }), { format: 'csv', data: 'a,b', mapping, game: 'lorcana' },
    'columns chosen by hand win over any app');
});

test('a column mapping needs the set and the number, or the name', () => {
  assert.deepEqual(cleanMapping({ name: 'A', set_code: '', number: 'B', place: 'D', bogus: 'C' }), { name: 'A', number: 'B', place: 'D' });
  assert.equal(mappingComplete({ set_name: 'A', number: 'B' }), true);
  assert.equal(mappingComplete({ set_code: 'A', number: 'B' }), true);
  // A name alone is looked up by name (#193); a number with no set names nothing.
  assert.equal(mappingComplete({ name: 'A' }), true);
  assert.equal(mappingComplete({ name: 'A', number: 'B' }), true);
  assert.equal(mappingComplete({ number: 'B' }), false);
  assert.equal(mappingComplete({ quantity: 'Q' }), false);
});

test('the apps an import and an export know', () => {
  assert.equal(appName('dreamborn'), 'Dreamborn.ink');
  assert.equal(appName('nope'), null);
  assert.equal(new Set(IMPORT_APPS.map(a => a.id)).size, IMPORT_APPS.length);
  assert.deepEqual(EXPORT_APPS.filter(a => a.magicOnly).map(a => a.id), ['moxfield', 'archidekt', 'deckbox', 'manabox']);
});

// A preview as POST /api/import answers one with `suggest`: 9 copies found, 3 of them
// here already. "Sol Ring" named no printing and has its usual one taken (one of its two
// copies is here); a misspelled line has two cards it could be, another has none.
const card = (id, more = {}) => ({ card_id: id, name: id, set_name: 'A set', number: '1', ...more });
const PREVIEW = {
  kind: 'csv', preset: 'moxfield', columns: { name: 'Name' },
  headers: ['Name', 'Set', 'Number', 'Qty'],
  summary: { copies: 9, here: 3, wishlist: 0, cert_conflicts: 0, games: { mtg: 9 } },
  matched: [{ game: 'mtg' }], matched_total: 3,
  resolved: { k1: 'demonic-tutor', k2: 'sol-ring' },
  asks: [
    { key: 'k2', rows: [3], name: 'Sol Ring', set: '', number: '', game: 'mtg', quantity: 2, here: 1, off: 'no_set', candidates: [card('sol-ring'), card('sol-ring-old')], taken: 'sol-ring', raw: [{ Name: 'Sol Ring', Qty: '2' }] },
    { key: 'k3', rows: [4, 7], name: 'Boltwve', set: 'FDN', number: '79', game: 'mtg', quantity: 4, here: 0, off: 'spelling', candidates: [card('boltwave'), card('bolt')], taken: null,
      raw: [{ Name: 'Boltwve', Set: 'FDN', Number: '79', Qty: '3' }, { Name: 'Boltwve', Set: 'FDN', Number: '79', Qty: '1' }] },
    { key: 'k4', rows: [5], name: '=HYPERLINK("x")', set: 'mh3', number: '999', game: 'mtg', quantity: 1, here: 0, off: 'not_found', candidates: [], taken: null, raw: [{ Name: '=HYPERLINK("x")', Set: 'mh3', Number: '999', Qty: '1' }] },
  ],
};
const [SOL_RING, BOLTWAVE, NOTHING] = PREVIEW.asks;

test('a line stands for its card, for the one it could be, or for none', () => {
  const at = (ask, answer) => { const { card: it, sure, out } = standing(ask, answer); return [it?.id ?? null, sure, out]; };
  assert.deepEqual(at(SOL_RING), ['sol-ring', true, false], 'taken without asking');
  assert.deepEqual(at(SOL_RING, null), ['sol-ring', false, true], 'and taken back');
  assert.deepEqual(at(SOL_RING, { id: 'sol-ring-old' }), ['sol-ring-old', true, false]);
  assert.deepEqual(at(BOLTWAVE), ['boltwave', false, false], 'the likeliest, until it is said');
  assert.deepEqual(at(BOLTWAVE, guessesFor(BOLTWAVE)[1]), ['bolt', true, false]);
  assert.deepEqual(at(BOLTWAVE, null), ['boltwave', false, true]);
  assert.deepEqual(at(NOTHING), [null, false, false]);
  assert.equal(guessesFor(BOLTWAVE)[0].game, 'mtg', 'a guess is a card of the line\'s game');
});

test('the numbers follow the answers', () => {
  const sum = (answers) => Object.values(tally(PREVIEW, answers)); // found, here, wanted, look
  assert.deepEqual(sum({}), [6, 3, 0, 2]);
  assert.deepEqual(sum({ k3: { id: 'boltwave' } }), [10, 3, 0, 1]);
  assert.deepEqual(sum({ k3: { id: 'boltwave' }, k4: null }), [10, 3, 0, 0], 'left out for good is an answer too');
  assert.deepEqual(sum({ k2: null }), [5, 2, 0, 2], 'the taken card goes, the copy of it that was here with it');
  assert.deepEqual(sum({ k2: { id: 'sol-ring-old' } }), [7, 2, 0, 2], 'another printing is two new copies');
  assert.deepEqual(sum({ k2: { id: 'sol-ring' } }), [6, 3, 0, 2], 'the same one again changes nothing');
  const wanted = { summary: { ...PREVIEW.summary, copies: 0, here: 0, wishlist: 2 }, asks: [{ ...BOLTWAVE, wishlist: true }] };
  assert.deepEqual(Object.values(tally(wanted, { k3: { id: 'boltwave' } })), [0, 0, 6, 0], 'a wanted card is no copy');
  assert.equal(cardsIn(PREVIEW), 14, 'every card in the list, found or not');
  assert.deepEqual(importChoices(PREVIEW, { k3: { id: 'boltwave' }, k2: null }), { k1: 'demonic-tutor', k3: 'boltwave' });
});

test('a line reads as the list has it', () => {
  assert.equal(lineOf(BOLTWAVE), 'Boltwve (FDN) 79');
  assert.equal(lineOf({ name: 'Mew ex', set_name: '151' }), 'Mew ex (151)');
  assert.equal(lineOf({ number: 'OP01-025' }), 'OP01-025');
});

test('a list of another game is recognized by how little of it is known', () => {
  const asks = (n, more) => Array.from({ length: n }, (_, i) => ({ ...NOTHING, key: `x${i}`, ...more }));
  assert.equal(looksForeign({ matched_total: 1, asks: asks(3) }), true);
  assert.equal(looksForeign({ matched_total: 2, asks: asks(3) }), false);
  assert.equal(looksForeign({ matched_total: 0, asks: [...asks(3), ...asks(2, { candidates: [card('a')] })] }), false, 'misspelled is still known');
  assert.equal(looksForeign({ matched_total: 0, asks: asks(9, { off: 'failed' }) }), false, 'the source being down says nothing');
  assert.deepEqual(gamesOf({ ...PREVIEW, asks: [...PREVIEW.asks, { game: 'lorcana' }] }), ['mtg', 'lorcana']);
  // Asked only where the list itself does not say which game it is of.
  assert.equal(namesNoGame({ kind: 'text' }), true);
  assert.equal(namesNoGame({ kind: 'csv', preset: 'mapped', columns: { name: 'A' } }), true);
  assert.equal(namesNoGame({ kind: 'csv', preset: 'generic', columns: { name: 'A', game: 'B' } }), false);
  assert.equal(namesNoGame(PREVIEW), false, 'Moxfield is for Magic');
  assert.equal(namesNoGame({ kind: 'json' }), false);
});

test('what stays out can be saved as it was, to correct and bring in again', () => {
  assert.deepEqual(leftOut(PREVIEW, {}).map(a => a.key), ['k3', 'k4'], 'no answer');
  assert.deepEqual(leftOut(PREVIEW, { k2: null, k3: { id: 'boltwave' } }).map(a => a.key), ['k2', 'k4'], 'or out on purpose');
  assert.deepEqual(leftOutFile(PREVIEW, { k3: null }, 'moxfield.haves.csv'), {
    name: 'moxfield.haves_not_imported.csv', type: 'text/csv',
    text: ['"Name","Set","Number","Qty"', '"Boltwve","FDN","79","3"', '"Boltwve","FDN","79","1"', `"'=HYPERLINK(""x"")","mh3","999","1"`].join('\r\n'),
  }, 'quotes doubled, and a formula written as text');
  const text = { kind: 'text', asks: [{ key: 'a', candidates: [], raw: [{ line: '4 Boltwve' }, { line: '1 Boltwve' }] }] };
  assert.deepEqual(leftOutFile(text, {}, 'Pasted list'), { name: 'Pasted list_not_imported.txt', text: '4 Boltwve\r\n1 Boltwve', type: 'text/plain' });
  const json = { kind: 'json', asks: [{ key: 'a', candidates: [], raw: [{ card_id: 'x', tags: ['a'] }] }, { key: 'b', candidates: [], raw: [{ name: 'Sol Ring' }] }] };
  assert.equal(leftOutFile(json, {}, 'cards.json').text, '"card_id","tags","name"\r\n"x","[""a""]",""\r\n"","","Sol Ring"', 'every column its rows have between them');
});
