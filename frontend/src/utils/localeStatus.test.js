// scripts/localeStatus.mjs: how complete a translation is and which texts still
// need a person to read them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { awaitingReview, fingerprint, localeStatus, statusTable, withoutReviewed } from '../../scripts/localeStatus.mjs';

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
  const marks = { 'a.hint': fingerprint('Hinweis'), 'b.save': fingerprint('Sichern') };
  assert.deepEqual(awaitingReview(de, marks), ['a.hint'], 'b.save was corrected, so it no longer matches');
  assert.equal(localeStatus(en, de, marks).machine, 1);
  // A text that was removed again is not waiting for anybody.
  assert.deepEqual(awaitingReview({}, marks), []);
});

test('the forms of one counted phrase are one text to review', () => {
  const de = { 'b.cards.one': '{count} Karte', 'b.cards.other': '{count} Karten' };
  const marks = Object.fromEntries(Object.entries(de).map(([k, v]) => [k, fingerprint(v)]));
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
