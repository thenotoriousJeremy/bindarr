// A run of collector numbers typed against one set (components/add/NumberRun.jsx): how a
// line is cut into numbers, which of the set's cards each one is, and the list of what
// went in. Pure: the page does the asking, this only reads.
import { numberKey, compareNumbers } from '../../../shared/cardFind.mjs';
import { parseRapidEntry, SUFFIX_NAMES } from './rapidEntry.js';
import { isSlab } from './slab.js';

// ---------------------------------------------------------------- the line

// A letter after the count ("133x3r") belongs to the number. In "3x133r" it already does:
// there the count comes first.
const LATE_LETTER = /^(.*\d)([x*])(\d+)([a-z])$/i;
function letterFirst(word) {
  const m = LATE_LETTER.exec(word);
  if (!m || (/^\d+$/.test(m[1]) && Number(m[1]) <= Number(m[3]))) return word;
  return `${m[1]}${m[4]}${m[2]}${m[3]}`;
}

// The numbers in a line: "151 131r, 146h" -> ['151', '131r', '146h']. What belongs to a
// number may stand apart from it: "133 x3", "3 x 133", "131 r", "TG 05". Full-width
// digits and commas, which Japanese keyboards type, count as plain ones.
export function splitRun(line) {
  return String(line ?? '').normalize('NFKC').replace(/×/g, 'x').replace(/[,;、]+/g, ' ')
    .replace(/(\S)\s+([x*])\s*(?=\d+(\s|$))/gi, '$1$2')
    .replace(/(^|\s)(\d+)\s*([x*])\s+(?=[a-z]*\d)/gi, '$1$2$3')
    .replace(/(\d)\s+([a-z])(?=[x*]\d|\s|$)/gi, (all, digit, letter) => (SUFFIX_NAMES[letter.toLowerCase()] ? digit + letter : all))
    .replace(/(^|\s)([a-z]{2,})\s+(?=\d)/gi, '$1$2')
    .split(/\s+/).filter(Boolean).map(letterFirst);
}

// ---------------------------------------------------------------- the set

const push = (map, key, card) => {
  const there = map.get(key);
  if (there) there.push(card); else map.set(key, [card]);
};

// A set's cards by their numbers. A game that prints its set's code into them (LOB-EN001,
// OP01-001) is typed without it, and where most cards have the same letters (EN001,
// SWSH001) without those as well.
export function numberIndex(cards) {
  const whole = new Map();
  const own = new Map(); // after the set's code
  const stems = new Map(); // without a letter at the end: 12 for 12a and 12b
  const letters = new Map();
  const numbered = [];
  for (const card of cards || []) {
    const key = numberKey(card.number);
    if (!key) continue;
    push(whole, key, card);
    const its = key.slice(key.lastIndexOf('-') + 1) || key;
    push(own, its, card);
    const m = /^(\D*)(\d+)(.*)$/.exec(its);
    if (!m) continue;
    if (m[3]) push(stems, m[1] + m[2], card);
    letters.set(m[1], (letters.get(m[1]) || 0) + 1);
    numbered.push({ letters: m[1], n: Number(m[2]), card });
  }
  const [usual] = [...letters].sort((a, b) => b[1] - a[1])[0] || [''];
  const last = numbered.filter(c => c.letters === usual).reduce((max, c) => (max && max.n >= c.n ? max : c), null);
  return { whole, own, stems, usual, last };
}

const exact = (index, number) => index.whole.get(numberKey(number)) || index.own.get(numberKey(number)) || null;

// Which of the set's cards have this number: several where only the person can tell (two
// printings of one number, or 12 where there are a 12a and a 12b).
export function cardsOf(index, number) {
  const key = numberKey(number);
  const hit = key && exact(index, key);
  if (hit) return hit;
  if (!/^\d+$/.test(key)) return [];
  const usual = index.usual + key;
  return index.own.get(usual) || index.stems.get(key) || index.stems.get(usual) || [];
}

// One number of a run, read against the set's cards:
//   { typed, number, printing, quantity, cards }   one card, or several to choose from
//   { typed, number, problem }                     'quantity', 'finish' (with `suffix`), or
//                                                  'none', with the set's `last` number if
//                                                  it is past that
// `printing` is null when none was typed. `typed` is without the count.
export function readNumber(index, word, game) {
  const entry = parseRapidEntry(word, game);
  if (entry.error === 'empty') return { typed: word, number: word, problem: 'none' };
  const { number, literal, suffix } = entry;
  if (entry.error === 'quantity') return { typed: number, number, problem: 'quantity' };
  const typed = literal || number;
  const quantity = entry.quantity || 1;
  // The letter may be part of the number (Magic's promo cards are numbered 123p).
  const lettered = literal && (entry.error || !exact(index, number)) && exact(index, literal);
  if (lettered) return { typed, number: literal, printing: null, quantity, cards: lettered };
  if (entry.error === 'finish') return { typed, number, problem: 'finish', suffix };
  const cards = cardsOf(index, number);
  if (cards.length) return { typed, number, printing: entry.printing, quantity, cards };
  const { last } = index;
  const past = last && /^\d+$/.test(number) && Number(number) > last.n;
  return { typed, number, problem: 'none', ...(past ? { last: last.card.number } : {}) };
}

// ---------------------------------------------------------------- what went in

// One line of the list: a card in one finish, condition and language.
// Each slab is a line of its own, for it is one with a number and not one of several alike.
export const rowKey = (card, copy, ids = []) => [card.id, copy.printing, copy.condition, copy.language, ...(isSlab(copy) ? [copy.grader, ids[0]] : [])].join('|');

// `rows` with the copies `ids` more of a card, its line now the first. `typed` is how it
// was asked for.
export function withCopies(rows, { typed, card, copy, ids }) {
  const key = rowKey(card, copy, ids);
  const before = rows.find(r => r.key === key);
  const row = { key, typed: typed ?? before?.typed, card, copy, ids: [...(before?.ids || []), ...ids] };
  return [row, ...rows.filter(r => r.key !== key)];
}

// The same with the line left where it is: + and − on a line.
export const withMore = (rows, key, ids) => rows.map(r => (r.key === key ? { ...r, ids: [...r.ids, ...ids] } : r));
export const withoutCopy = (rows, key, id) => rows
  .map(r => (r.key === key ? { ...r, ids: r.ids.filter(one => one !== id) } : r))
  .filter(r => r.ids.length > 0);

// The same once a line's card was opened and perhaps changed: `found` are its copies as
// they are now (POST /collection/lookup). One in another condition gets a line of its own,
// and one that is gone leaves the list.
export function withChanged(rows, key, found) {
  return rows.flatMap(row => {
    if (row.key !== key) return [row];
    const lines = new Map();
    for (const c of found) {
      const copy = { printing: c.printing, condition: c.condition, language: c.language, ...(isSlab(c) ? { grader: c.grader, grade: c.grade, cert_number: c.cert_number } : {}) };
      const its = rowKey(row.card, copy, [c.entry_id]);
      if (!lines.has(its)) lines.set(its, { ...row, key: its, copy, ids: [] });
      lines.get(its).ids.push(c.entry_id);
    }
    return [...lines.values()];
  });
}

export const copiesOf = (rows) => rows.reduce((sum, r) => sum + r.ids.length, 0);

// What the copies of these lines are worth, for totalPrices (convertPrice.js). `values`
// is a Map of copy id -> { amount, currency }.
export const amountsOf = (rows, values) => rows.flatMap(r => r.ids.map(id => values.get(id)).filter(Boolean));

// The cards of the list the set had none of before: by id, in the order of the set.
export function gapsFilled(rows, before) {
  const seen = new Map();
  for (const { card } of rows) if (before.has(card.id)) seen.set(card.id, card);
  return [...seen.values()].sort((a, b) => compareNumbers(a.number, b.number));
}
