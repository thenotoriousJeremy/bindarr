import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADING, certNumber, certPage, gradeWords, isSlab, labelFinish, labelText, readCode, slabName } from './slab.js';

test('a slab is a graded copy, named by its grader and its grade', () => {
  assert.deepEqual(GRADING, ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'AGS']);
  assert.equal(isSlab({ grader: 'PSA' }), true);
  assert.equal(isSlab({ grader: 'Raw' }), false);
  assert.equal(isSlab({}), false);
  assert.equal(isSlab(null), false);
  assert.equal(slabName('BGS', 9.5), 'BGS 9.5');
  assert.equal(slabName('PSA', null), 'PSA', 'real, but not graded');
  assert.equal(slabName('PSA', ''), 'PSA');
});

test("a grade's short words are written out", () => {
  const said = { 'GEM MT 10': 'Gem Mint', 'MINT 9': 'Mint', 'NM-MT 8': 'Near Mint-Mint', 'NM-MT+ 8.5': 'Near Mint-Mint+', 'NM 7': 'Near Mint', 'NM-MT 8 (OC)': 'Near Mint-Mint', AUTHENTIC: 'Authentic', 'AUTHENTIC ALTERED': 'Authentic Altered' };
  for (const [label, words] of Object.entries(said)) assert.equal(gradeWords(label), words, label);
  assert.equal(gradeWords(''), '');
  assert.equal(gradeWords(null), '');
});

test('a label in one line, without what it leaves out', () => {
  assert.equal(labelText({ year: '1999', brand: 'POKEMON GAME', subject: 'CHARIZARD-HOLO', card_number: '4', variety: '1ST EDITION' }), '1999 POKEMON GAME CHARIZARD-HOLO #4 1ST EDITION');
  assert.equal(labelText({ year: '1993', brand: 'MAGIC ALPHA', subject: 'LIGHTNING BOLT', card_number: '', variety: null }), '1993 MAGIC ALPHA LIGHTNING BOLT');
});

test('the finish is the one on the label, where the game has it', () => {
  const charizard = { game: 'pokemon', rarity: 'Rare Holo', price_holofoil: 300 };
  const finish = (subject, variety, card = charizard) => labelFinish({ subject, variety }, card);
  assert.equal(finish('CHARIZARD-HOLO', '1ST EDITION'), '1st Edition', 'over the holo');
  assert.equal(finish('CHARIZARD-HOLO', ''), 'Holofoil');
  assert.equal(finish('CHARIZARD-REV.FOIL', ''), 'Reverse Holofoil');
  assert.equal(finish('PIKACHU', '', { game: 'pokemon', rarity: 'Common', price_normal: 1 }), 'Normal', 'nothing said: as the card usually is');
  assert.equal(finish('SOL RING', 'ETCHED FOIL', { game: 'mtg', rarity: 'Rare', price_etched: 5 }), 'Etched');
  assert.equal(finish('SOL RING', '1ST EDITION', { game: 'mtg', rarity: 'Rare', price_normal: 5 }), 'Normal', 'Magic has no such finish');
  assert.equal(labelFinish(null, charizard), 'Holofoil', 'a card found by hand');
});

test('a number as each grader has it', () => {
  assert.equal(certNumber('PSA', ' 8261 3901'), '82613901');
  assert.equal(certNumber('PSA', '#82613901'), '82613901');
  assert.equal(certNumber('PSA', '８２６１'), '8261', 'typed on a Japanese keyboard');
  assert.equal(certNumber('BGS', '#0012345678'), '0012345678');
  assert.equal(certNumber('TAG', 'a1234567'), 'A1234567');
  assert.equal(certNumber('PSA', null), '');
  assert.equal(certNumber('AGS', '#0014 2853'), '00142853', 'the zeros in front are part of it');
});

test("a slab's page at its grader", () => {
  assert.equal(certPage('PSA', '82613901'), 'https://www.psacard.com/cert/82613901');
  assert.equal(certPage('PSA', ' #82613901'), 'https://www.psacard.com/cert/82613901');
  assert.equal(certPage('TAG', 'y1267951'), 'https://my.taggrading.com/card/Y1267951');
  assert.equal(certPage('AGS', '00142853'), 'https://agscard.com/feed/00142853/view');
  assert.equal(certPage('AGS', '142853'), 'https://agscard.com/feed/00142853/view', 'typed without the zeros');
  for (const [grader, number] of [['AGS', ''], ['AGS', null], ['PSA', 'none'], ['TAG', '../x'], ['TAG', '1234567?a=2'], ['BGS', '0012345678'], ['CGC', '4123456789'], ['PSA', 'PSA 10 82613901'], ['PSA', '82613901-2'], ['PSA', '8.26E+07'], ['AGS', 'AGS7 00142853'], ['AGS', '001428530'], ['Raw', '1'], [undefined, '1']]) assert.equal(certPage(grader, number), null, `${grader} ${number}`);
});

test('the code on a label says who graded the card, and its number', () => {
  const read = {
    'https://www.psacard.com/cert/82613901/psa': ['PSA', '82613901'],
    'https://www.psacard.com/cert/82613901': ['PSA', '82613901'],
    'https://www.beckett.com/grading/card-lookup?item_type=BGS&item_id=0012345678': ['BGS', '0012345678'],
    'https://www.cgccards.com/certlookup/4123456789/': ['CGC', '4123456789'],
    'https://my.taggrading.com/card/a1234567': ['TAG', 'A1234567'],
    'https://agscard.com/feed/00142853/view': ['AGS', '00142853'],
    'https://gosgc.com/cert?certCode=1234567': ['SGC', '1234567'],
    82613901: [null, '82613901'],
  };
  for (const [code, [grader, number]] of Object.entries(read)) assert.deepEqual(readCode(code), { grader, number }, code);
  for (const code of ['https://example.com/82613901', 'https://www.psacard.com/', 'HELLO', 'WIFI:S:home;P:12345678;;', '', null]) assert.equal(readCode(code), null, String(code));
});
