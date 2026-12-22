import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  importFormatFor, unmatchedCsv, rowsLeftOut, importBody, importChoices, copiesToImport, cleanMapping, mappingComplete,
  IMPORT_APPS, EXPORT_APPS, appName, formatOfText,
} from './collectionImport.js';

test('the extension picks the import format', () => {
  assert.equal(importFormatFor('collection.json'), 'json');
  assert.equal(importFormatFor('Deck.TXT'), 'manabox');
  assert.equal(importFormatFor('tcgplayer.csv'), 'csv');
  // A spreadsheet saved as CSV, or no extension at all: the CSV mappers sort it out.
  assert.equal(importFormatFor('cards'), 'csv');
  assert.equal(importFormatFor(undefined), 'csv');
});

test('pasted text is told apart by its first line', () => {
  assert.equal(formatOfText('{"cards": []}'), 'json');
  assert.equal(formatOfText('  [\n {"name": "Sol Ring"}]'), 'json');
  assert.equal(formatOfText('Name,Set,Number\nSol Ring,C21,263'), 'csv');
  assert.equal(formatOfText('Name\tSet\tNumber'), 'csv');
  assert.equal(formatOfText('1 Sol Ring (C21) 263\n4 Lightning Bolt (2X2) 117'), 'manabox');
  assert.equal(formatOfText('4x Kozilek, the Great Distortion, foil'), 'manabox', 'a count first is a list, commas or not');
  assert.equal(formatOfText('Charizard ex'), 'manabox');
  assert.equal(formatOfText(''), 'manabox');
});

// A preview, as POST /api/import answers one: two cards found, one row that could
// be either of two cards, one that matched nothing.
const PREVIEW = {
  kind: 'csv',
  headers: ['Name', 'Set', 'Number', 'Qty'],
  summary: { copies: 3, wishlist: 0 },
  resolved: { k1: 'mtg-a', k2: 'mtg-b' },
  ambiguous: [{ key: 'k3', rows: [4], quantity: 2, raw: [{ Name: 'Mickey Mouse', Set: '1', Number: '4', Qty: '2' }] }],
  unmatched: [{ row: 5, raw: { Name: '=HYPERLINK("x")', Set: 'mh3', Number: '999', Qty: '1' } }],
};

test('the rows left out, as a CSV under the file\'s own header row', () => {
  assert.deepEqual(rowsLeftOut(PREVIEW, {}).map(r => r.Name), ['=HYPERLINK("x")', 'Mickey Mouse']);
  assert.deepEqual(rowsLeftOut(PREVIEW, { k3: 'lorcana-b' }).map(r => r.Name), ['=HYPERLINK("x")'], 'a picked row goes in');
  const csv = unmatchedCsv(rowsLeftOut(PREVIEW, {}), PREVIEW.headers);
  assert.equal(csv, [
    '"Name","Set","Number","Qty"',
    `"'=HYPERLINK(""x"")","mh3","999","1"`,
    '"Mickey Mouse","1","4","2"',
  ].join('\r\n'), 'quotes doubled, and a formula written as text');
});

test('a file without a header row (JSON, a decklist) gets every column its rows have', () => {
  assert.equal(unmatchedCsv([{ card_id: 'x', tags: ['a'] }, { name: 'Sol Ring' }]),
    '"card_id","tags","name"\r\n"x","[""a""]",""\r\n"","","Sol Ring"');
  assert.equal(unmatchedCsv([{ line: '1 Sol Ring (C21) 263' }]), '"line"\r\n"1 Sol Ring (C21) 263"');
  assert.equal(unmatchedCsv([]), '');
});

test('the import sends the file, how it is read, and the cards to use', () => {
  const file = { name: 'x.csv', format: 'csv', data: 'a,b' };
  assert.deepEqual(importBody({ ...file, preset: '', mapping: null, game: '' }, { preview: true }), { format: 'csv', data: 'a,b', preview: true });
  assert.deepEqual(importBody({ ...file, preset: 'deckbox', mapping: null }), { format: 'csv', data: 'a,b', preset: 'deckbox' });
  const mapping = { set_code: 'Set', number: 'Number' };
  assert.deepEqual(importBody({ ...file, preset: 'deckbox', mapping, game: 'lorcana' }), { format: 'csv', data: 'a,b', mapping, game: 'lorcana' },
    'columns chosen by hand win over any app');
  // A list of lines says no game, so the one the person picks goes along with it;
  // a CSV read by its app does not take one.
  const list = { name: 'x.txt', format: 'manabox', data: '1 Sol Ring' };
  assert.deepEqual(importBody({ ...list, preset: '', mapping: null, game: 'lorcana' }), { format: 'manabox', data: '1 Sol Ring', game: 'lorcana' });
  assert.deepEqual(importBody({ ...file, preset: '', mapping: null, game: 'lorcana' }), { format: 'csv', data: 'a,b' });
  assert.deepEqual(importChoices(PREVIEW, { k3: 'lorcana-b', k9: '' }), { k1: 'mtg-a', k2: 'mtg-b', k3: 'lorcana-b' });
  assert.equal(copiesToImport(PREVIEW, {}), 3);
  assert.equal(copiesToImport(PREVIEW, { k3: 'lorcana-b' }), 5, 'a picked row adds its copies');
  assert.equal(copiesToImport(null), 0);
});

test('a column mapping needs the set and the number, or the name', () => {
  assert.deepEqual(cleanMapping({ name: 'A', set_code: '', number: 'B', bogus: 'C' }), { name: 'A', number: 'B' });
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
