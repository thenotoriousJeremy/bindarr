import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONDITIONS, PRINTINGS, getPrintings, conditionLabel, conditionShort, hasFinishes, namedPages, pageName, printingLabel, turnedTo } from './cardOptions.js';
import { getPrintingBadgeLabel } from './cardPrinting.js';
import { translate } from './translate.js';

const en = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
const de = JSON.parse(readFileSync(new URL('../locales/de.json', import.meta.url), 'utf8'));
const tEn = (key, vars) => translate(en, en, 'en', key, vars);
const tDe = (key, vars) => translate(de, en, 'de', key, vars);
// Echoes the key, to see which one a label asked for.
const tKey = (key) => `<${key}>`;

test('a swipe turns one page, or the two that face each other', () => {
  const walk = (start, by, total, single) => { const seen = [start]; for (let i = 0; i < 6; i++) seen.push(turnedTo(seen.at(-1), by, total, single)); return seen; };
  assert.deepEqual(walk(0, 1, 4, true), [0, 1, 2, 3, 3, 3, 3]);
  assert.deepEqual(walk(3, -1, 4, true), [3, 2, 1, 0, 0, 0, 0]);
  // Page 1 alone, then 2 and 3, 4 and 5, and 6 alone.
  assert.deepEqual(walk(0, 1, 6, false), [0, 1, 3, 5, 5, 5, 5]);
  assert.deepEqual(walk(5, -1, 6, false), [5, 3, 1, 0, 0, 0, 0]);
  assert.equal(turnedTo(2, 1, 5, false), 3, 'from the right-hand page too');
  assert.equal(turnedTo(4, 1, 5, false), 4, 'the last two stay');
});

test('every stored condition and printing has an English label', () => {
  for (const c of CONDITIONS) {
    assert.equal(conditionLabel(tEn, c), c, `${c} reads as itself in English`);
    assert.notEqual(conditionShort(tEn, c), `condition.short.${c}`, `${c} has a short form`);
  }
  for (const p of PRINTINGS) assert.equal(printingLabel(tEn, p), p, `${p} reads as itself in English`);
  assert.deepEqual(CONDITIONS.map(c => conditionShort(tEn, c)), ['NM', 'LP', 'MP', 'HP', 'DMG']);
});

test('labels translate; the stored value does not change', () => {
  assert.equal(conditionLabel(tDe, 'Lightly Played'), 'Leicht bespielt');
  assert.equal(printingLabel(tDe, '1st Edition'), '1. Auflage');
  // Untranslated in de.json: falls back to English key by key.
  assert.equal(conditionLabel(tDe, 'Near Mint'), 'Near Mint');
  assert.deepEqual(CONDITIONS, ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged']);
});

test('printing labels follow the game, as the picker does', () => {
  assert.equal(printingLabel(tKey, 'Holofoil', 'pokemon'), '<printing.holofoil>');
  assert.equal(printingLabel(tKey, 'Holofoil', 'mtg'), '<printing.foil>');
  assert.equal(printingLabel(tKey, 'Normal', 'lorcana'), '<printing.nonfoil>');
  assert.equal(printingLabel(tKey, 'Normal'), '<printing.normal>', 'no game: the stored finish');
  // A Pokémon-only finish on a Magic row (an old import) still gets its own name.
  assert.equal(printingLabel(tKey, 'Reverse Holofoil', 'mtg'), '<printing.reverseHolofoil>');
  for (const game of ['pokemon', 'mtg', 'lorcana']) {
    for (const { value, label } of getPrintings(game)) assert.equal(printingLabel(tEn, value, game), label);
  }
});

test('a game with one finish names none', () => {
  assert.deepEqual(getPrintings('champions').map(p => p.value), ['Normal']);
  assert.deepEqual(['champions', 'pokemon', 'mtg', 'custom', undefined].map(hasFinishes), [false, true, true, true, true]);
  assert.equal(printingLabel(tEn, 'Normal', 'champions'), '');
});

test('a value with no key shows as stored', () => {
  assert.equal(conditionLabel(tKey, 'Mint'), 'Mint');
  assert.equal(conditionShort(tKey, 'Mint'), 'Mint');
  assert.equal(printingLabel(tKey, 'Gilded'), 'Gilded');
  // Etched is a finish now (Magic's etched foil), so it has a key of its own.
  assert.equal(printingLabel(tKey, 'Etched', 'mtg'), '<printing.etched>');
  assert.equal(conditionLabel(tKey, null), '');
  assert.equal(printingLabel(tKey, undefined), '');
});

test('a page or row is named in the app\'s language, unless its owner named it', () => {
  const page = { id: 9, idx: 3, label: null, display_label: 'Page 3' };
  assert.equal(pageName(tEn, page, 'Binder'), 'Page 3');
  assert.equal(pageName(tDe, page, 'Binder'), 'Seite 3');
  assert.equal(pageName(tDe, page, 'Toploader Binder'), 'Seite 3');
  assert.equal(pageName(tDe, { ...page, display_label: 'Row 3' }, 'Box'), 'Reihe 3');
  assert.equal(pageName(tDe, { ...page, label: 'Holos', display_label: 'Holos' }, 'Binder'), 'Holos');
  // A server older than the app sends only its own, English name.
  assert.equal(pageName(tDe, { display_label: 'Page 3' }, 'Binder'), 'Page 3');
  assert.equal(pageName(tDe, undefined, 'Binder'), '');
  assert.deepEqual(namedPages(tDe, [page], 'Binder'), [{ ...page, display_label: 'Seite 3' }]);
  assert.deepEqual(namedPages(tDe, undefined, 'Binder'), []);
});

test('thumbnail badges', () => {
  assert.equal(getPrintingBadgeLabel('Holofoil', tEn), 'HOLO');
  assert.equal(getPrintingBadgeLabel('Reverse Holofoil', tEn), 'REV');
  assert.equal(getPrintingBadgeLabel('1st Edition', tEn), '1ST');
  assert.equal(getPrintingBadgeLabel('Promo', tEn), 'PRM');
  assert.equal(getPrintingBadgeLabel('Normal', tEn), '', 'Normal has no badge');
  assert.equal(getPrintingBadgeLabel(undefined, tEn), '');
});
