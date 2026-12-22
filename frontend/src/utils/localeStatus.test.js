// scripts/localeStatus.mjs: how complete a translation is and which texts still
// need a person to read them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { awaitingReview, filled, localeStatus, markOf, outdated, problemsOf, statusTable, toTranslate, withoutReviewed } from '../../scripts/localeStatus.mjs';

const en = {
  'a.title': 'Title', 'a.hint': 'Hint', 'b.save': 'Save',
  'b.cards.one': '{count} card', 'b.cards.other': '{count} cards',
};

test('a counted phrase is one text, whatever forms the language needs', () => {
  const ru = { 'a.title': 'Название', 'b.cards.one': '{count} карта', 'b.cards.few': '{count} карты', 'b.cards.many': '{count} карт', 'b.cards.other': '{count} карты' };
  const status = localeStatus(en, ru);
  assert.equal(status.total, 4);
  assert.equal(status.done, 2);
  assert.deepEqual(status.missing, ['a.hint', 'b.save']);
  assert.equal(status.percent, 50);
});

test('nothing is called complete while a text is missing', () => {
  const big = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, 'x']));
  const almost = { ...big };
  delete almost.k7;
  assert.equal(localeStatus(big, almost).percent, 99);
  assert.equal(localeStatus(big, big).percent, 100);
});

test('a machine text counts until somebody changes it', () => {
  const de = { 'a.title': 'Titel', 'a.hint': 'Hinweis', 'b.save': 'Speichern' };
  const marks = { 'a.hint': markOf(en, 'a.hint', 'Hinweis'), 'b.save': markOf(en, 'b.save', 'Sichern') };
  assert.deepEqual(awaitingReview(de, marks), ['a.hint'], 'b.save was corrected, so it no longer matches');
  assert.equal(localeStatus(en, de, marks).machine, 1);
  // A text that was removed again is not waiting for anybody.
  assert.deepEqual(awaitingReview({}, marks), []);
});

test('the forms of one counted phrase are one text to review', () => {
  const de = { 'b.cards.one': '{count} Karte', 'b.cards.other': '{count} Karten' };
  const marks = Object.fromEntries(Object.entries(de).map(([k, v]) => [k, markOf(en, k, v)]));
  assert.equal(localeStatus(en, de, marks).machine, 1);
});

test('approving takes one text, all forms of a phrase, or a whole group off the list', () => {
  const marks = { 'a.title': '1', 'a.hint': '2', 'ab.other-thing': '3', 'b.cards.one': '4', 'b.cards.other': '5' };
  assert.deepEqual(Object.keys(withoutReviewed(marks, ['a.title'])), ['a.hint', 'ab.other-thing', 'b.cards.one', 'b.cards.other']);
  assert.deepEqual(Object.keys(withoutReviewed(marks, ['b.cards'])), ['a.title', 'a.hint', 'ab.other-thing']);
  assert.deepEqual(Object.keys(withoutReviewed(marks, ['a.'])), ['ab.other-thing', 'b.cards.one', 'b.cards.other'], 'the group ends at the dot');
});

test('the table lines up', () => {
  const rows = [{ locale: 'de', percent: 100, missing: [], machine: 12, machinePercent: 40 }, { locale: 'zh-Hant', percent: 7, missing: ['a', 'b'], machine: 0, machinePercent: 0 }];
  const lines = statusTable(rows).split('\n');
  assert.equal(lines.length, 3);
  assert.equal(new Set(lines.map(l => l.length)).size, 1);
  assert.match(lines[1], /^de\s+100%\s+0\s+12 \(40%\)$/);
});

test('what to translate asks for the plural forms the language has', () => {
  assert.deepEqual(toTranslate(en, { 'a.title': 'タイトル' }, 'ja'), { 'a.hint': 'Hint', 'b.save': 'Save', 'b.cards.other': '{count} cards' });
  assert.deepEqual(Object.keys(toTranslate(en, {}, 'ru')).slice(3), ['b.cards.one', 'b.cards.few', 'b.cards.many', 'b.cards.other']);
  assert.equal(toTranslate(en, {}, 'ru')['b.cards.few'], '{count} cards');
});

test('filling adds each text beside its neighbour in English and changes none', () => {
  const de = { 'b.save': 'Sichern', 'a.title': 'Titel' };
  const { dict, added } = filled(en, de, { 'b.cards.other': '{count} Karten', 'a.hint': 'Hinweis', 'b.cards.one': '{count} Karte', 'a.title': 'Überschrift' });
  assert.deepEqual(added, ['a.hint', 'b.cards.one', 'b.cards.other']);
  assert.deepEqual(Object.keys(dict), ['b.save', 'b.cards.one', 'b.cards.other', 'a.title', 'a.hint'], 'in the order that file has');
  assert.equal(dict['a.title'], 'Titel', 'a text that was there stays');
  assert.deepEqual(filled(en, { 'b.cards.one': 'x' }, { 'b.cards.other': 'y' }).added, [], 'nor is a half-finished phrase finished by a machine');
});

test('problems: placeholders, unknown keys and unfinished plurals', () => {
  assert.deepEqual(problemsOf(en, { 'a.title': 'Titel', 'b.cards.one': '{count} Karte', 'b.cards.other': '{count} Karten' }, 'de'), []);
  const found = problemsOf(en, { 'a.titel': 'x', 'a.hint': 'Hinweis {n}', 'b.cards.one': 'Karte' }, 'de');
  assert.equal(found.length, 4);
  assert.match(found.join('\n'), /"a\.titel" is not a key[^]*unknown placeholder \{n\}[^]*missing the placeholder \{count\}[^]*missing "b\.cards\.other"/);
  assert.match(problemsOf(en, {}, 'not a tag')[0], /not a valid language tag/);
});

test('problems: a form may name the number where English leaves it out', () => {
  const counted = { 'c.undo.one': 'Removed the copy.', 'c.undo.other': 'Removed {count} copies.' };
  assert.deepEqual(problemsOf(counted, { 'c.undo.one': 'Kopie entfernt.', 'c.undo.other': '{count} Kopien entfernt.' }, 'de'), []);
  assert.deepEqual(problemsOf(counted, { 'c.undo.one': '{count} Kopie entfernt.', 'c.undo.other': '{count} Kopien entfernt.' }, 'de'), []);
  assert.match(problemsOf(counted, { 'c.undo.one': '{n} Kopie entfernt.', 'c.undo.other': '{count} Kopien entfernt.' }, 'de').join(), /unknown placeholder \{n\}/);
});

test('a machine text goes out of date with its English, a person\'s never does', () => {
  const ru = { 'a.title': 'Заголовок', 'a.hint': 'Совет', 'b.save': 'Сохранить', 'b.cards.one': '{count} карта', 'b.cards.few': '{count} карты', 'b.cards.many': '{count} карт', 'b.cards.other': '{count} карты' };
  const marks = Object.fromEntries(['a.title', 'a.hint', 'b.cards.one', 'b.cards.few', 'b.cards.many', 'b.cards.other'].map(k => [k, markOf(en, k, ru[k])]));
  assert.deepEqual(outdated(en, ru, marks), []);
  const now = { ...en, 'a.title': 'Heading', 'b.save': 'Keep', 'b.cards.other': '{count} copies' };
  assert.deepEqual(outdated(now, ru, marks), ['a.title', 'b.cards'], 'b.save has no mark: a person wrote it');
  assert.deepEqual(outdated(now, { ...ru, 'a.title': 'Название' }, marks), ['b.cards'], 'nor does a corrected one');
  assert.deepEqual(Object.keys(toTranslate(now, ru, 'ru', marks)), ['a.title', 'b.cards.one', 'b.cards.few', 'b.cards.many', 'b.cards.other']);
  const { dict, added } = filled(now, ru, { 'a.title': 'Шапка', 'a.hint': 'Нет', 'b.save': 'Нет' }, marks);
  assert.deepEqual(added, ['a.title']);
  assert.deepEqual(dict, { ...ru, 'a.title': 'Шапка' });
  assert.deepEqual(Object.keys(dict), Object.keys(ru), 'and stays where it was');
});
