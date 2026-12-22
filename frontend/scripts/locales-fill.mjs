// Fill what a language lacks from a machine translation, and replace a machine's
// texts whose English has changed since. Every text it writes goes on the "to review"
// list; one that a person wrote, corrected or approved is never changed.
//
// Run twice (from frontend/), with the name of a file of your own:
//   npm run locales:fill -- de todo.json     writes what German lacks, in English
//   (translate the right-hand sides)
//   npm run locales:fill -- de todo.json     puts them into de.json
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { filled, markOf, problemsOf, readMarks, toTranslate, writeMarks } from './localeStatus.mjs';

const [locale, file] = process.argv.slice(2);
const stop = (message) => { console.error(message); process.exit(1); };
if (!locale || !file) stop('Usage: npm run locales:fill -- <language> <file.json>');

const localeFile = (name) => new URL(`../src/locales/${name}.json`, import.meta.url);
if (locale === 'en' || !existsSync(localeFile(locale))) stop(`There is no translation called ${locale}.`);
const read = (from) => JSON.parse(readFileSync(from, 'utf8').replace(/^\uFEFF/, ''));
const raw = readFileSync(localeFile(locale), 'utf8');
const en = read(localeFile('en'));
const dict = JSON.parse(raw);
const marks = readMarks(locale);
const missing = toTranslate(en, dict, locale, marks);

if (!existsSync(file)) {
  if (!Object.keys(missing).length) stop(`${locale} lacks nothing.`);
  writeFileSync(file, `${JSON.stringify(missing, null, 2)}\n`);
  console.log(`${file}: ${Object.keys(missing).length} texts to translate. Run this again when they are.`);
  process.exit();
}

const texts = read(file);
if (Object.keys(texts).every(key => texts[key] === missing[key])) stop(`Nothing in ${file} is translated yet.`);
const { dict: next, added } = filled(en, dict, texts, marks);
if (!added.length) stop(`${locale} has every text in ${file} already.`);
const problems = problemsOf(en, Object.fromEntries(added.map(key => [key, texts[key]])), locale);
if (problems.length) stop(`${problems.join('\n')}\n\nNothing was changed.`);

const eol = raw.includes('\r\n') ? '\r\n' : '\n';
writeFileSync(localeFile(locale), `${JSON.stringify(next, null, 2)}\n`.replace(/\n/g, eol));
writeMarks(locale, { ...marks, ...Object.fromEntries(added.map(key => [key, markOf(en, key, texts[key])])) });
console.log(`${locale}: ${added.length} written, to be read by somebody who speaks it.`);
const same = added.filter(key => texts[key] === missing[key]);
if (same.length) console.log(`The same as in English, which is right for a name only: ${same.join(', ')}`);
