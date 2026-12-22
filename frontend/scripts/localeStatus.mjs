// How finished each translation is, what is wrong with it, and which of its texts a
// machine wrote, for check-locales.mjs (the report), locales-fill.mjs (adding a
// machine's texts) and locales-reviewed.mjs (approving them).
//
// Machine-written texts are recorded in scripts/machine-translated/<locale>.json as
// { key: "<fingerprint of the text>:<fingerprint of the English it was made from>" }.
// A text somebody has since corrected no longer matches its fingerprint, so it stops
// counting by itself: a translator edits the locale file and nothing else. One that
// was right all along is taken off the list with `npm run locales:reviewed`. One
// whose English has changed since is out of date, and `npm run locales:fill` offers
// it again.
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

// The English a text stands for. A form English doesn't have goes by its `other`.
const englishOf = (en, key) => en[key] ?? en[`${baseOf(key)}.other`] ?? en[baseOf(key)];

export const markOf = (en, key, text) => `${fingerprint(text)}:${fingerprint(englishOf(en, key))}`;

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
  return Object.keys(marks).filter(k => k in dict && fingerprint(dict[k]) === marks[k].split(':')[0]);
}

// Those of them whose English has changed since, each counted phrase once.
export function outdated(en, dict, marks = {}) {
  const old = awaitingReview(dict, marks).filter(k => fingerprint(englishOf(en, k)) !== marks[k].split(':')[1]);
  return [...new Set(old.map(baseOf))];
}

export function localeStatus(en, dict, marks = {}) {
  const { simple, plurals } = textsOf(en);
  const has = new Set(Object.keys(dict).map(baseOf));
  const missing = [...simple.filter(k => !(k in dict)), ...plurals.filter(b => !has.has(b))];
  const total = simple.length + plurals.length;
  const done = total - missing.length;
  const machine = new Set(awaitingReview(dict, marks).map(baseOf)).size;
  return { total, done, missing, machine, outdated: outdated(en, dict, marks), percent: percentOf(done, total), machinePercent: percentOf(machine, total) };
}

// Rounded down, so nothing is called complete while a text is missing.
const percentOf = (n, total) => (total ? Math.floor((n / total) * 100) : 100);

// The marks after `keys` have been read and approved. A name ending in a dot, or
// in nothing the marks hold, is a group: "import." approves every import.* text.
export function withoutReviewed(marks, names) {
  const covered = (key) => names.some(n => n === key || n === baseOf(key) || (n.endsWith('.') && key.startsWith(n)));
  return Object.fromEntries(Object.entries(marks).filter(([key]) => !covered(key)));
}

const placeholders = (s) => new Set(String(s).match(/\{(\w+)\}/g) || []);

// The plural forms a language needs, or null for a name that is no language tag.
export function pluralForms(locale) {
  try { return new Intl.PluralRules(locale).resolvedOptions().pluralCategories; } catch { return null; }
}

// What in a locale file would break the interface, as sentences.
//
// A plural key lives in the file as "<base>.<category>". The categories differ per
// language (Japanese needs one form, Russian three), so a translation is compared
// against the base, never against English's own set of categories.
export function problemsOf(en, dict, locale) {
  const forms = pluralForms(locale);
  if (!forms) return [`"${locale}" is not a valid language tag -- name the file after a BCP-47 tag (de.json, pt-BR.json, zh-Hant.json)`];
  const problems = [];
  for (const [key, value] of Object.entries(dict)) {
    if (typeof value !== 'string') {
      problems.push(`"${key}" must be a string, got ${Array.isArray(value) ? 'array' : typeof value}`);
      continue;
    }
    const source = englishOf(en, key);
    if (source == null) {
      problems.push(`"${key}" is not a key in en.json (typo, or a key renamed upstream)`);
      continue;
    }
    // English may say "the copy" for one; Russian counts 21 and 31 with the same form
    // and has to name the number. The app hands every form of a phrase the same values.
    const want = placeholders(source);
    const known = new Set([...want, ...placeholders(en[`${baseOf(key)}.other`] ?? '')]);
    const got = placeholders(value);
    for (const p of want) if (!got.has(p)) problems.push(`"${key}" is missing the placeholder ${p} -- the app needs it to inject a value`);
    for (const p of got) if (!known.has(p)) problems.push(`"${key}" has an unknown placeholder ${p}; en.json only uses ${[...known].join(' ') || '(none)'}`);
  }
  // A plural that was started has to be finished: a missing category would fall
  // back to English for only some counts, which reads as a bug rather than as an
  // untranslated string.
  for (const base of textsOf(en).plurals) {
    if (!forms.some(form => `${base}.${form}` in dict)) continue;
    for (const form of forms) {
      if (!(`${base}.${form}` in dict)) {
        problems.push(`plural "${base}" is missing "${base}.${form}" -- ${locale} needs the ${forms.join(', ')} form${forms.length > 1 ? 's' : ''}`);
      }
    }
  }
  return problems;
}

// What a machine could still do for a language, in English: { key: text } for every
// text that is missing or out of date, with a key for each plural form it needs.
export function toTranslate(en, dict, locale, marks = {}) {
  const { missing, outdated: old } = localeStatus(en, dict, marks);
  return Object.fromEntries([...missing, ...old].flatMap(key => (key in en
    ? [[key, en[key]]]
    : pluralForms(locale).map(form => [`${key}.${form}`, englishOf(en, `${key}.${form}`)]))));
}

// `dict` with a machine's `texts` in it, each new one beside the text it follows in
// English, and the keys that went in. A text the language already has is somebody's
// work and stays, unless it is a machine's own and out of date.
export function filled(en, dict, texts, marks = {}) {
  const place = new Map();
  for (const key of Object.keys(en)) if (!place.has(baseOf(key))) place.set(baseOf(key), place.size);
  const has = new Set(Object.keys(dict).map(baseOf));
  outdated(en, dict, marks).forEach(base => has.delete(base));
  const at = (key) => place.get(baseOf(key)) ?? Infinity;
  const form = (key) => ['zero', 'one', 'two', 'few', 'many', 'other'].indexOf(key.slice(baseOf(key).length + 1));
  const added = Object.keys(texts).filter(key => !has.has(baseOf(key))).sort((a, b) => at(a) - at(b) || form(a) - form(b));
  const keys = Object.keys(dict);
  for (const key of added) {
    if (key in dict) continue;
    let after = -1;
    keys.forEach((k, i) => { if (at(k) <= at(key) && (after < 0 || at(k) >= at(keys[after]))) after = i; });
    keys.splice(after + 1, 0, key);
  }
  const chosen = new Set(added);
  return { dict: Object.fromEntries(keys.map(k => [k, chosen.has(k) ? texts[k] : dict[k]])), added };
}

// A table for a terminal, widest language name first column.
export function statusTable(rows) {
  const lines = [['', 'complete', 'missing', 'by machine, to review'], ...rows.map(r => [
    r.locale, `${r.percent}%`, String(r.missing.length), r.machine ? `${r.machine} (${r.machinePercent}%)` : '0',
  ])];
  const widths = lines[0].map((_, i) => Math.max(...lines.map(l => l[i].length)));
  return lines.map(l => l.map((cell, i) => (i ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('   ')).join('\n');
}
