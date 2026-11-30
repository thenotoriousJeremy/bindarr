// The search-syntax cheat sheet (components/ScryfallSyntaxHelp.jsx), rendered open
// with react-dom/server through Vite's SSR loader, as renderSmoke.test.js renders
// every view. Each box lists what it answers: the collection its copies' own
// keywords for every game (and Magic's while Magic is in view), the deck
// builder and card search Magic's alone. Every line has its English text (a key
// missing from en.json would show as the key), and every example shown is one
// that box accepts — the cheat sheet never teaches a query that fails.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';
import { checkSearchSyntax, compileCollectionFilter } from './scryfallSyntax.js';
import { compileFilter } from '../../../shared/scryfallQuery.mjs';
import { LANGUAGES } from './languages.js';

installBrowserGlobals();

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
// Text only, as on screen: React separates adjacent text with <!-- --> comments.
const textOf = (html) => decode(html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
// Every example in the list, one query each ('c:g   c=wu' is two).
const examplesOf = (html) => [...html.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)]
  .flatMap(m => decode(m[1].replace(/<!--.*?-->/g, '')).split(/\s{3,}/));

async function draw(props) {
  const { default: Help } = await renderer.load('/src/components/ScryfallSyntaxHelp.jsx');
  const html = renderer.render(Help, { defaultOpen: true, ...props });
  return { html, text: textOf(html), examples: examplesOf(html) };
}

// The collection's own keywords, as the help must list them: one example each.
const COPY_KEYWORDS = ['cond', 'finish', 'is:foil', 'is:etched', 'is:reverse', 'is:1st', 'is:trade', 'is:fav', 'is:graded',
  'is:signed', 'is:altered', 'is:misprint', 'is:proxy', 'is:unsorted', 'is:filed', 'qty', 'paid', 'value', 'gain', 'note',
  'tag', 'box', 'added'];
const listsKeyword = (examples, keyword) => examples.some(e => (keyword.includes(':') ? e === keyword || e.split(' ').includes(keyword) : new RegExp(`^-?\\(?${keyword}(!=|<=|>=|[:=<>])`).test(e)));

const NO_RAW_KEYS = /\bsyntax(Help)?\.[a-z]/;

test('the collection lists its copies\' keywords and, with every game in view, Magic\'s', async () => {
  const { text, examples } = await draw({ context: 'collection' });
  for (const keyword of COPY_KEYWORDS) assert.ok(listsKeyword(examples, keyword), `${keyword} has an example`);
  assert.match(text, /Search syntax works here, e\.g\. cond>=lp is:foil/);
  assert.match(text, /Search by name, or filter with keywords\./);
  assert.match(text, /Your copies, in every game/);
  assert.match(text, /cond>=lp Condition, best to worst: nm, lp, mp, hp, dmg/);
  assert.match(text, /added<30d added>=2026-01 Added in the last 30 days, or since a date/);
  assert.match(text, /Magic cards t:creature Type line contains a word/);
  assert.match(text, /Full syntax guide on Scryfall/);
  assert.equal(examples.filter(e => e === 'is:foil').length, 1, 'is:foil is listed once, with the copies');
  assert.doesNotMatch(text, NO_RAW_KEYS, 'every label has its text');
  for (const example of examples) assert.equal(compileCollectionFilter(example)?.error ?? null, null, `${example} works in the collection`);
});

test('a collection narrowed to another game lists only what its rows answer', async () => {
  const { text, examples } = await draw({ context: 'collection', game: 'pokemon' });
  for (const keyword of COPY_KEYWORDS) assert.ok(listsKeyword(examples, keyword), `${keyword} has an example`);
  assert.ok(examples.includes('lang:ja') && examples.includes('usd>5'), 'language and price are every game\'s');
  assert.ok(!examples.includes('t:creature') && !examples.includes('m:{2}{G}'), 'no Magic keywords');
  assert.doesNotMatch(text, /Magic cards|Your copies, in every game/, 'one list needs no headings');
  assert.doesNotMatch(text, /Scryfall/, 'no Scryfall guide or wording');
  assert.doesNotMatch(text, NO_RAW_KEYS);
  for (const example of examples) assert.equal(compileCollectionFilter(example)?.error ?? null, null, `${example} works in the collection`);
});

test('a collection narrowed to Magic lists both', async () => {
  const { text } = await draw({ context: 'collection', game: 'mtg' });
  assert.match(text, /Your copies, in every game .* Magic cards .* Full syntax guide on Scryfall/);
});

test('the deck builder lists only the Magic keywords its search answers', async () => {
  const { text, examples } = await draw({ context: 'deck' });
  assert.ok(!examples.some(e => /^(cond|finish|qty|paid|value|gain|note|tag|box|added)\W/.test(e) || e === 'is:trade'), 'no copy keywords');
  assert.match(text, /Scryfall syntax works here, e\.g\. t:creature c:g cmc<=3/);
  assert.match(text, /Search by name, or filter with Scryfall syntax\./);
  assert.match(text, /is:foil Your foil copies/);
  assert.match(text, /Your collection can be filtered by the keywords above\./);
  assert.doesNotMatch(text, NO_RAW_KEYS);
  // Answered by the server's compileFilter, which is not the collection's.
  for (const example of examples) assert.doesNotThrow(() => compileFilter(example, { languages: LANGUAGES }), example);
});

test('card search lists Scryfall\'s keywords, which Scryfall answers', async () => {
  const { text, examples } = await draw({});
  assert.match(text, /Type a card name, or search with Scryfall syntax\./);
  assert.match(text, /is:foil Printed in foil/);
  assert.match(text, /Every keyword in Scryfall's guide works in card search/);
  assert.ok(!examples.includes('cond>=lp'));
  assert.doesNotMatch(text, NO_RAW_KEYS);
  for (const example of examples) assert.equal(checkSearchSyntax(example), null, `${example} reads`);
});

test('the list stays closed until asked for', async () => {
  const { default: Help } = await renderer.load('/src/components/ScryfallSyntaxHelp.jsx');
  for (const context of ['search', 'deck', 'collection']) {
    const html = renderer.render(Help, { context });
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /role="note"/);
  }
});
