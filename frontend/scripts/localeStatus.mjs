// How finished each translation is, and which of its texts a machine wrote, for
// check-locales.mjs (the report) and locales-reviewed.mjs (approving texts).
//
// Machine-written texts are recorded in scripts/machine-translated/<locale>.json as
// { key: fingerprint of the text the machine wrote }. A text somebody has since
// corrected no longer matches its fingerprint, so it stops counting by itself: a
// translator edits the locale file and nothing else. One that was right all along
// is taken off the list with `npm run locales:reviewed`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PLURAL_SUFFIX } from '../src/utils/translate.js';

const marksFile = (locale) => new URL(`./machine-translated/${locale}.json`, import.meta.url);

export function readMarks(locale) {
  return existsSync(marksFile(locale)) ? JSON.parse(readFileSync(marksFile(locale), 'utf8')) : {};
}

export function writeMarks(locale, marks) {
  const file = marksFile(locale);
  if (!Object.keys(marks).length) { rmSync(file, { force: true }); return; }
  mkdirSync(new URL('.', file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(marks, null, 2)}\n`);
}

export const fingerprint = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 8);

const baseOf = (key) => key.replace(PLURAL_SUFFIX, '');

// What there is to translate: every plain key, and each counted phrase once,
// whatever number of forms a language needs for it.
export function textsOf(en) {
  const keys = Object.keys(en);
  return {
    simple: keys.filter(k => !PLURAL_SUFFIX.test(k)),
    plurals: [...new Set(keys.filter(k => PLURAL_SUFFIX.test(k)).map(baseOf))],
  };
}

// Keys still waiting for a person: the machine wrote them and nobody has changed
// or approved them since.
export function awaitingReview(dict, marks = {}) {
  return Object.keys(marks).filter(k => k in dict && fingerprint(dict[k]) === marks[k]);
}

export function localeStatus(en, dict, marks = {}) {
  const { simple, plurals } = textsOf(en);
  const has = new Set(Object.keys(dict).map(baseOf));
  const missing = [...simple.filter(k => !(k in dict)), ...plurals.filter(b => !has.has(b))];
  const total = simple.length + plurals.length;
  const done = total - missing.length;
  const machine = new Set(awaitingReview(dict, marks).map(baseOf)).size;
  return { total, done, missing, machine, percent: percentOf(done, total), machinePercent: percentOf(machine, total) };
}

// Rounded down, so nothing is called complete while a text is missing.
const percentOf = (n, total) => (total ? Math.floor((n / total) * 100) : 100);

// The marks after `keys` have been read and approved. A name ending in a dot, or
// in nothing the marks hold, is a group: "import." approves every import.* text.
export function withoutReviewed(marks, names) {
  const covered = (key) => names.some(n => n === key || n === baseOf(key) || (n.endsWith('.') && key.startsWith(n)));
  return Object.fromEntries(Object.entries(marks).filter(([key]) => !covered(key)));
}

// A table for a terminal, widest language name first column.
export function statusTable(rows) {
  const lines = [['', 'complete', 'missing', 'by machine, to review'], ...rows.map(r => [
    r.locale, `${r.percent}%`, String(r.missing.length), r.machine ? `${r.machine} (${r.machinePercent}%)` : '0',
  ])];
  const widths = lines[0].map((_, i) => Math.max(...lines.map(l => l[i].length)));
  return lines.map(l => l.map((cell, i) => (i ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('   ')).join('\n');
}
