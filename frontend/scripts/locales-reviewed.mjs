// Take machine-written texts off the "to review" list once somebody who speaks the
// language has read them and found them right. A text that was wrong needs nothing
// from this: correcting it in the locale file is enough.
//
// Run (from frontend/):
//   npm run locales:reviewed -- de import.          every text of the import screens
//   npm run locales:reviewed -- de deck.checkout    one text
//   npm run locales:reviewed -- de --all
import { readFileSync } from 'node:fs';
import { awaitingReview, readMarks, withoutReviewed, writeMarks } from './localeStatus.mjs';

const [locale, ...names] = process.argv.slice(2);
if (!locale || !names.length) {
  console.error('Usage: npm run locales:reviewed -- <language> <text or group.> [...]   (or --all)');
  process.exit(1);
}
const dict = JSON.parse(readFileSync(new URL(`../src/locales/${locale}.json`, import.meta.url), 'utf8'));
const marks = readMarks(locale);
const waiting = awaitingReview(dict, marks);
// Written back without the texts that were corrected or removed since, too.
const current = Object.fromEntries(waiting.map(k => [k, marks[k]]));
const left = names.includes('--all') ? {} : withoutReviewed(current, names);
const approved = waiting.length - Object.keys(left).length;
if (!approved) {
  console.error(`No text of ${locale} waiting for review matches ${names.join(', ')}.`);
  process.exit(1);
}
writeMarks(locale, left);
console.log(`${locale}: ${approved} approved, ${Object.keys(left).length} left to review.`);
