// What a card's language is called on screen.
// Run: `node --test src/utils/languages.test.js`
import test from 'node:test';
import assert from 'node:assert/strict';
import { langInText, langLabel, langName, setReference } from './languages.js';
import { setActiveLocale } from './translate.js';

const inLocale = (locale, read) => {
  setActiveLocale(locale);
  try { return read(); } finally { setActiveLocale('en'); }
};

test('a language is named in the app\'s language, from its name or its code', () => {
  assert.deepEqual(['Japanese', 'ja', 'JAPANESE'].map(langLabel), ['Japanese', 'Japanese', 'Japanese']);
  assert.deepEqual(inLocale('de', () => ['Japanese', 'ja', 'English'].map(langLabel)), ['Japanisch', 'Japanisch', 'Englisch']);
  assert.equal(inLocale('ja', () => langLabel('Japanese')), '日本語');
});

test('it is written small inside a sentence where the language does that', () => {
  assert.deepEqual(inLocale('es', () => [langLabel('de'), langInText('de')]), ['Alemán', 'alemán']);
  assert.deepEqual(inLocale('ru', () => [langLabel('ja'), langInText('ja')]), ['Японский', 'японский']);
});

test('the two Chinese ones stay apart', () => {
  assert.deepEqual(['zh-tw', 'zh-cn'].map(langLabel), ['Chinese (Traditional)', 'Chinese (Simplified)']);
  const german = inLocale('de', () => ['zh-tw', 'Chinese (Simplified)'].map(langLabel));
  assert.deepEqual(german, ['Chinesisch (traditionell)', 'Chinesisch (vereinfacht)']);
});

test('a language that is not in the table keeps its name, and none has none', () => {
  assert.equal(inLocale('de', () => langLabel('Phyrexian')), 'Phyrexian');
  assert.equal(langLabel(null), '');
  assert.equal(langLabel(''), '');
});

test('a card is referred to by its set code and number, or the number where no code is printed', () => {
  assert.equal(setReference({ game: 'pokemon', set_id: 'sv8pt5', number: '25' }), 'sv8pt5 #25');
  assert.equal(setReference({ game: 'champions', set_id: 'champions-core', number: '2' }), '#2');
  assert.equal(setReference({ game: 'champions', set_id: 'champions-core' }), null);
});

test('what is stored stays English', () => {
  assert.equal(inLocale('de', () => langName('ja')), 'Japanese');
});
