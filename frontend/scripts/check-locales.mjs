// Gate for translation pull requests: en.json is the source of truth, every other
// locale file is checked against it.
//
// Fails on things that break the UI (bad JSON, unknown keys, dropped or invented
// {placeholders}, a half-filled plural). Untranslated keys are only reported --
// an unfinished translation is fine, it falls back to English key by key. So are
// the texts a machine wrote and nobody has read yet (scripts/localeStatus.mjs).
//
// Run: npm run check:locales           (from frontend/)
//      npm run check:locales -- de     also lists what German still needs
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Same definition of "this key is a plural" the app itself uses at runtime.
import { PLURAL_SUFFIX } from '../src/utils/translate.js';
import { awaitingReview, localeStatus, pluralForms, problemsOf, readMarks, statusTable } from './localeStatus.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'locales');
const wanted = process.argv[2];

const read = (file) => {
  try {
    return JSON.parse(readFileSync(join(DIR, file), 'utf8'));
  } catch (err) {
    console.error(`${file}: not valid JSON -- ${err.message}`);
    process.exit(1);
  }
};

const en = read('en.json');
let errors = 0;
const files = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'en.json');
const rows = [];
if (wanted && !files.includes(`${wanted}.json`)) {
  console.error(`There is no ${wanted}.json. Languages: ${files.map(f => f.replace(/\.json$/, '')).join(', ')}`);
  process.exit(1);
}

for (const file of files) {
  const dict = read(file);
  const locale = file.replace(/\.json$/, '');
  const problems = problemsOf(en, dict, locale);
  problems.forEach(problem => console.error(`${file}: ${problem}`));
  errors += problems.length;
  if (!pluralForms(locale)) continue;

  const marks = readMarks(locale);
  const status = { locale, ...localeStatus(en, dict, marks) };
  rows.push(status);
  if (wanted === locale) {
    const list = (title, keys, text) => keys.length && console.log(`${title}\n${keys.map(k => `  ${k}\n${text(k)}`).join('\n')}\n`);
    const english = (k) => `      en  ${en[k] ?? en[`${k}.other`] ?? en[`${k.replace(PLURAL_SUFFIX, '')}.other`]}`;
    list(`Not translated yet, shown in English (${status.missing.length}):`, status.missing, english);
    list(`Written by a machine from an English text that has changed since (${status.outdated.length}):`, status.outdated, english);
    const machine = awaitingReview(dict, marks);
    list(`Written by a machine, not read by anybody yet (${machine.length}):`, machine, k => `${english(k)}\n      ${locale}  ${dict[k]}`);
  }
}
if (rows.length) console.log(`${statusTable(rows)}\n\n${rows[0].total} texts in English. A missing one is shown in English.`);
const old = rows.filter(r => r.outdated.length);
if (old.length) {
  console.log(`Machine texts whose English has changed since: ${old.map(r => `${r.locale} ${r.outdated.length}`).join(', ')}. "npm run locales:fill" offers them again.`);
}

if (errors) {
  console.error(`\n${errors} problem${errors > 1 ? 's' : ''} found. See docs/TRANSLATING.md.`);
  process.exit(1);
}
console.log(files.length ? '\nAll locale files OK.' : 'No translations yet -- see docs/TRANSLATING.md.');
