// The ways to add cards as they are first drawn, rendered through Vite's SSR loader and
// react-dom/server like renderSmoke.test.js: no effects, no requests.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
const PIKACHU = {
  id: 'sv1-25', name: 'Pikachu', game: 'pokemon', set_name: 'Scarlet & Violet', number: '25', rarity: 'Common',
  image_url: 'https://images.bindarr.test/sv1-25.png', price_trend: 0.4, price_normal: 0.4, price_reverse_holofoil: 1.25, price_currency: 'USD',
};

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test("a stepper for each of the game's finishes, with the counts asked for", async () => {
  const { default: FinishQuantities } = await load('/src/components/FinishQuantities.jsx');
  const html = render(FinishQuantities, { game: 'pokemon', counts: { Normal: 2, 'Reverse Holofoil': 1 }, onChange: noop, card: PIKACHU });
  for (const finish of ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo']) {
    assert.match(html, new RegExp(`aria-label="One more ${finish}"`), finish);
  }
  assert.doesNotMatch(html, /Etched/, 'no Pokémon card is etched');
  assert.match(html, /aria-label="Copies of Normal"[^>]*value="2"|value="2"[^>]*aria-label="Copies of Normal"/);
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="One fewer Holofoil"/, 'nothing to take away from 0');
  assert.match(html, /\$1\.25/, "the reverse holo's own price");
  assert.match(html, /Copies per finish/);
});

test("Magic's steppers are its own finishes, by Magic's names", async () => {
  const { default: FinishQuantities } = await load('/src/components/FinishQuantities.jsx');
  const html = render(FinishQuantities, { game: 'mtg', counts: { Normal: 1 }, onChange: noop });
  for (const finish of ['Nonfoil', 'Foil', 'Etched']) assert.match(html, new RegExp(`aria-label="One more ${finish}"`), finish);
  assert.doesNotMatch(html, /Reverse Holofoil/);
});

test('a slab before it goes in: what the label says, and what only the owner knows', async () => {
  const { default: SlabCard } = await load('/src/components/add/SlabCard.jsx');
  const props = { card: PIKACHU, grader: 'PSA', number: '900', boxes: [{ id: 3, name: 'Slab box' }], box: null, onBox: noop, onAdd: noop, onWrong: noop };
  const cert = { grader: 'PSA', grade: 8, grade_label: 'NM-MT 8', year: '2023', brand: 'POKEMON', subject: 'PIKACHU-REV.FOIL', card_number: '25', population: 2, population_higher: 0 };
  const told = render(SlabCard, { ...props, cert });
  assert.match(told, /PSA 8, Near Mint-Mint/);
  assert.match(told, /this grade 2 times, and never a higher one/);
  assert.match(told, /<option value="Reverse Holofoil" selected="">/, 'the finish of the label');
  assert.match(told, /\$1\.25/, 'and its price, ungraded');
  assert.doesNotMatch(told, />Grade</, 'the label has said it');
  assert.match(told, /<option value="3">Slab box</);
  const byHand = render(SlabCard, { ...props, grader: 'BGS', cert: null });
  assert.match(byHand, />Grade</);
  assert.match(byHand, /<select[^>]*required=""[^>]*><option value="" disabled="" selected="">Pick a grade</, 'not left out by mistake');
  const held = render(SlabCard, { ...props, cert, held: true });
  assert.doesNotMatch(held, /Add it|<select/, 'one that is there already is only shown');
  const first = render(SlabCard, { ...props, cert: { ...cert, variety: '1ST EDITION' } });
  assert.doesNotMatch(first, /ungraded/, "no price of its finish is known, and another finish's would mislead");
});

test('the add form asks for copies per finish, not one quantity and one finish', async () => {
  const { default: AddCardDialog } = await load('/src/components/AddCardDialog.jsx');
  const html = render(AddCardDialog, { card: PIKACHU, start: { printing: 'Reverse Holofoil' }, onClose: noop, showToast: noop });
  assert.match(html, /Copies per finish/);
  assert.match(html, /aria-label="Copies of Reverse Holofoil"[^>]*value="1"/);
  assert.match(html, /<button type="submit"[^>]*>Add to Collection</);
  assert.match(html, /placeholder="Today&#x27;s value"/, 'a blank price is filled in by the server');
  assert.doesNotMatch(html, />Printing</, 'no single finish picker');
  assert.doesNotMatch(html, />Quantity</);
  assert.doesNotMatch(html, /Not this one/, 'only a scan can have found the wrong card');
  const scanned = render(AddCardDialog, { card: { ...PIKACHU, language: 'English' }, start: { language: 'Japanese' }, onWrong: noop, onClose: noop, showToast: noop });
  assert.match(scanned, /Not this one\?/);
  assert.match(scanned, /<option value="Japanese" selected="">/, 'the language that is scanned, though this printing stands in for it');
});

// Bringing in a list (components/add/ImportPage.jsx), as POST /api/import previews one:
// four rows found, one of them here already, a line that is off, one that is nothing, and
// one whose usual printing is taken.
const guess = { card_id: 'mtg-b', name: 'Boltwave', set_id: 'mtg-fdn', set_name: 'Foundations', number: '79' };
const PREVIEW = {
  preview: true, kind: 'csv', preset: 'moxfield', detected: 'moxfield', headers: ['Count', 'Name', 'Edition', 'Collector Number'],
  columns: { name: 'Name', set_code: 'Edition', number: 'Collector Number', quantity: 'Count' },
  samples: [{ Count: '1', Name: 'Demonic Tutor', Edition: 'cmm', 'Collector Number': '509' }],
  summary: {
    copies: 7, cards: 4, here: 1, wishlist: 0, by_name: 1, finishes: { Normal: 3, Holofoil: 3, Etched: 1 }, games: { mtg: 7 },
    flags: { signed: 0, altered: 2, misprint: 0, proxy: 1, favorite: 0, for_trade: 3 }, graded: 0, tags: [{ name: 'Ramp', new: true }],
    cert_conflicts: 1, skipped_zero: 2, clamped: 0, undated: 0, finish_adjusted: 0,
  },
  matched: [{
    row: 2, key: 'k1', card_id: 'mtg-a', name: 'Demonic Tutor', set: 'cmm', set_name: 'Commander Masters', number: '509', game: 'mtg', quantity: 1, here: 1, by_name: false,
    wishlist: false, printing: 'Etched', condition: 'Near Mint', language: 'English', flags: [], trade: 1, favorite: false, grader: null, grade: null, cert_number: null, tags: ['Ramp'], place: 'Rares',
  }],
  matched_total: 4, resolved: { k1: 'mtg-a', k2: 'mtg-c' },
  asks: [
    { key: 'k2', rows: [3], name: 'Sol Ring', set: '', set_name: '', number: '', game: 'mtg', quantity: 1, here: 0, raw: [{}], off: 'no_set', candidates: [{ ...guess, card_id: 'mtg-c', name: 'Sol Ring' }], taken: 'mtg-c' },
    { key: 'k3', rows: [4], name: 'Boltwve', set: 'FDN', set_name: '', number: '79', game: 'mtg', quantity: 4, here: 0, raw: [{}], off: 'spelling', candidates: [guess], taken: null },
    { key: 'k4', rows: [6], name: 'Not A Card', set: 'mh3', set_name: '', number: '999', game: 'mtg', quantity: 1, here: 0, raw: [{}], off: 'not_found', candidates: [], taken: null },
  ],
  places: [{ name: 'Rares', copies: 5, id: null }, { name: 'Trades', copies: 2, id: 4 }],
  cert_conflicts: [{ row: 7, name: 'Sol Ring', grader: 'PSA', cert: '111', held_by: 'Sol Ring', earlier_row: null }],
};
const BOXES = [{ id: 3, name: 'Kanto binder', type: 'Binder', game: 'pokemon' }, { id: 4, name: 'Trades', type: 'Box', game: 'any' }];
const plain = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

test('a list before it goes in: what was found, what needs a look, and where it goes', async () => {
  const { default: ImportCheck } = await load('/src/components/add/ImportCheck.jsx');
  const draw = (answers, preview = PREVIEW) => render(ImportCheck, {
    preview, readAs: { preset: '', mapping: null, game: 'mtg' }, answers, game: 'mtg', locations: BOXES, busy: false, problem: null, disabled: false,
    onAnswer: noop, onReadAs: noop, onColumns: noop, onAgain: noop, onSave: noop, onBringIn: noop,
  });
  const html = draw({});
  const text = plain(html);
  assert.match(text, /^Read as a file from Moxfield\. Change 6 cards found 2 lines need a look 1 already here from an earlier import /);
  assert.match(text, /Also read from it: Foil 3 · Etched 1 · Altered 2 · Proxy 1 · 3 for trade · New tag: Ramp /);
  assert.match(text, /1 graded card has a cert number already in your collection .* 2 rows have a quantity of 0 and are skipped\./);
  assert.match(text, /Boltwve \(FDN\) 79 4 Spelled differently Boltwave Foundations · #79 Yes Another/);
  assert.match(text, /Not A Card \(mh3\) 999 1 Nothing like it found Find it/);
  assert.match(text, /Lines without an answer stay out\. Save them as a file/);
  assert.doesNotMatch(text, /Yes to all/, 'nothing to say yes to at once: only one has a card');
  assert.match(html, /aria-pressed="false"[^>]*aria-label="Yes, Boltwve \(FDN\) 79 is Boltwave"/);
  assert.match(text, /1 line doesn't say which printing, so the usual one is taken 6 cards just as the list has them Graded cards left out/);
  assert.match(text, /Where do they go\? Where the file says Not put away Trades Make the container you don't have yet: Rares Skip the 1 already here Bring in 6 cards$/);
  assert.doesNotMatch(text, /Kanto binder/, 'no Magic card goes in a binder for Pokémon');

  const answered = plain(draw({ k3: { ...guess, id: 'mtg-b', game: 'mtg' }, k4: null }));
  assert.match(answered, /10 cards found 0 lines need a look .*Stays out Find it.*Bring in 10 cards$/);
  // The same file again: nothing is new, and "0 cards found" would say something else.
  const again = draw({}, { ...PREVIEW, summary: { ...PREVIEW.summary, copies: 7, here: 7 }, asks: [] });
  assert.match(plain(again), /Change 7 already here from an earlier import .*Bring in 0 cards$/);
  assert.match(again, /<button[^>]*disabled=""[^>]*>[^<]*(?:<!-- -->)?[^<]*Bring in 0 cards/);
});

test('which column is which: every column for every detail, and what is needed at least', async () => {
  const { default: ColumnMapper } = await load('/src/components/add/ColumnMapper.jsx');
  const draw = (columns, more = {}) => render(ColumnMapper, { headers: PREVIEW.headers, samples: PREVIEW.samples, columns, game: 'mtg', problem: null, onRead: noop, onCancel: noop, ...more });
  const html = draw({ name: 'Name' });
  assert.match(plain(html), /Which column is which\?.*Card name Not in this file Count Name Edition Collector Number e\.g\. Demonic Tutor/);
  assert.match(html, /<option value="mtg" selected="">/, 'the game of rows that name none');
  // A name column alone is enough: each card is looked up by name (#193).
  assert.doesNotMatch(html, /type="submit"[^>]*disabled/);
  assert.match(draw({ quantity: 'Count' }), /type="submit"[^>]*disabled/, 'nothing to read until a column names the card');
  assert.doesNotMatch(plain(draw({ name: 'Name', game: 'Edition' })), /Game, where a row names none/);
  assert.match(plain(draw({ name: 'Name' }, { problem: 'No such column.' })), /No such column\./);
});

test('what became of a list, with the way back', async () => {
  const { default: ImportDone } = await load('/src/components/add/ImportDone.jsx');
  const draw = (done) => plain(render(ImportDone, { done, busy: false, onUndo: noop, onSave: noop, onSeeAll: noop }));
  const answer = { count: 8, wishlisted: 0, already: 0, full: 0, refused: 0, places_created: [], batch_id: 'b', left: 0 };
  assert.equal(draw(answer), '8 cards are in. Undo All my cards');
  assert.equal(draw({ ...answer, wishlisted: 2, already: 3, full: 1, refused: 2, places_created: [{ id: 1, name: 'Rares' }, { id: 2, name: 'Holiday box' }], left: 1 }),
    '8 cards are in. 2 cards went on your Wishlist. 3 were here already. 1 found no room where it was to go, so it isn\'t put away. '
    + '2 aren\'t what their container is for, so they aren\'t put away. New in Storage: Rares and Holiday box. 1 line stayed out. Save them as a file Undo All my cards');
  assert.equal(draw({ ...answer, count: 0, wishlisted: 2, batch_id: null }), '2 cards went on your Wishlist. All my cards', 'a wanted card is no copy to take back');
  assert.equal(draw({ undone: 8 }), 'Import undone: 8 copies removed.');
});

// A ready-made deck (components/add/PreconPage.jsx): what became of it. What is asked
// before that comes with the server's answers, which no render test waits for.
test('what became of a ready-made deck', async () => {
  const { default: PreconDone } = await load('/src/components/add/PreconDone.jsx');
  const draw = (done) => plain(render(PreconDone, { done, busy: false, onUndo: noop, onOpen: noop, onSeeAll: noop }));
  const done = { name: 'Death Toll', added: 7, unplaced: 1, place: { id: 3, name: 'Death Toll' }, deck: { id: 9, name: 'Death Toll' }, batch_id: 'b', unresolved: [{ name: 'Demonic Covenant', set: 'DSC', number: '19', count: 1, board: 'mainBoard' }] };
  assert.match(draw(done), /^Death Toll is in Added 7 cards to your collection\. 1 card did not fit .* deck box of their own\. 1 card could not be found .*: 1 Demonic Covenant \(DSC 19\) Undo Open the deck$/);
  assert.match(draw({ ...done, deck: null }), /Undo All my cards$/, 'no deck to open');
  assert.equal(draw({ undone: true, name: 'Death Toll' }), 'Death Toll was taken out again');
});
