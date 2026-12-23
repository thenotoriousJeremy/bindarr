// The search box's own rules (utils/finder.js), and what it finds without a
// connection (utils/finderOffline.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  across, askAgain, foundNothing, findUrl, resultsUrl, elsewhereUrl, everyUrl, sectionsOf, rowsOf, nextRow, chipText, placeText, stackPlaceText,
  withoutChip, withoutName, lineOfName, lineTitle, toggleFilter, isPriceOn, copyToAdd, recentOf, remember, recentShown, forgetRecent,
} from './finder.js';
import { openOffline } from './finderOffline.js';
import { demoFind } from '../demo/find.js';

// Names the text and its values, so a test reads like the screen.
const t = (key, values) => (values ? `${key}(${Object.values(values).join(', ')})` : key);
const card = (id, name, more = {}) => ({ id, name, game: 'pokemon', set_id: 'sv3pt5', set_name: '151', number: '006', language: 'English', rarity: 'Common', ...more });
const stack = (id, more = {}) => ({ card: card(id, id), qty: 1, finish: 'Holofoil', condition: 'Near Mint', language: 'English', entries: [7], place: null, places: 0, unplaced: 1, ...more });
const answer = (more = {}) => ({
  game: 'pokemon', q: 'x', words: ['x'], chips: [], bad: [], also: [], fix: null, hints: [], sets: [], places: [], decks: [],
  have: { copies: 0, cards: 0, rows: [] }, cards: { total: 0, more: false, rows: [] }, ...more,
});
const shape = (sections) => sections.map(s => [s.key, s.rows.map(r => r.id), s.count ?? null, s.all ?? null]);

test('a question leaves out what it does not ask', () => {
  assert.equal(findUrl({ game: 'pokemon', q: 'mew 151/165', lang: 'en', deep: false, recent: [] }), '/api/find?game=pokemon&q=mew+151%2F165&lang=en');
  assert.equal(findUrl({ game: 'mtg', q: '', deep: true, recent: ['a', 'b'] }), '/api/find?game=mtg&deep=1&recent=a%2Cb');
  assert.equal(resultsUrl({ game: 'mtg', q: 'bolt', scope: 'mine', offset: 60 }), '/api/find/all?game=mtg&q=bolt&scope=mine&offset=60');
  assert.equal(elsewhereUrl('bolt', ['mtg', 'fab']), '/api/find/elsewhere?q=bolt&games=mtg%2Cfab');
  assert.equal(everyUrl({ q: 'bolt', games: ['mtg', 'fab'], deep: true }), '/api/find/every?q=bolt&deep=1&games=mtg%2Cfab');
});

test('it asks again only while there is more to come, and gives up in time', () => {
  const asked = {};
  assert.deepEqual(askAgain({ asking: 'open' }, 100, asked), { wait: 250, deep: true });
  assert.deepEqual(askAgain({ asking: 'open' }, 900, asked), { wait: 0, deep: true });
  assert.deepEqual(askAgain({ asking: 'running' }, 900, asked), { wait: 700, deep: false });
  assert.deepEqual(askAgain({ asking: null, list: { state: 'loading' } }, 900, asked), { wait: 1500, deep: false });
  assert.equal(askAgain({ asking: null, list: { state: 'ready' } }, 900, asked), null);
  let times = 0;
  while (askAgain({ asking: 'running' }, 900, asked)) times++;
  assert.equal(times, 24);

  assert.equal(foundNothing(answer({ asking: null, list: { state: 'ready' } })), true);
  assert.equal(foundNothing(answer({ asking: 'running' })), false, 'still being looked up');
  assert.equal(foundNothing(answer({ asking: null, list: { state: 'loading' } })), false, 'the list is still coming in');
  assert.equal(foundNothing(answer({ asking: null, places: [{ id: 1 }] })), false);
  assert.equal(foundNothing(answer({ q: ' ', asking: null })), false);
});

test('own copies come first, then the rest, with what there is more of', () => {
  const own = stack('a', { qty: 2 });
  const sections = sectionsOf(answer({
    have: { copies: 5, cards: 2, rows: [own] },
    cards: { total: 9, more: false, rows: [{ card: card('b', 'b'), have: 0, want: null }] },
    sets: [{ id: 'sv3', name: 'Obsidian Flames' }], decks: [{ id: 4, name: 'Deck' }], places: [{ id: 2, name: 'Box' }],
  }));
  assert.deepEqual(shape(sections), [
    ['have', ['own|a|Holofoil|Near Mint|English'], 5, 'mine'],
    ['cards', ['card|b'], 9, 'all'],
    ['sets', ['set|sv3'], null, null],
    ['storage', ['deck|4', 'place|2'], null, null],
  ]);
  assert.equal(rowsOf(sections).length, 5);
  // Everything found is on screen: nothing more to see.
  const few = sectionsOf(answer({ have: { copies: 2, cards: 1, rows: [own] }, cards: { total: 2, more: false, rows: [{ card: card('b', 'b') }] } }));
  assert.deepEqual(few.map(s => s.all), [null, null]);
});

test('a number that is also a set: the set, then the cards numbered so in one list', () => {
  const sections = sectionsOf(answer({
    q: '151', words: [], chips: [{ k: 'no', val: '151', at: [0] }], sets: [{ id: 'sv3pt5', name: '151' }],
    have: { copies: 1, cards: 1, rows: [stack('mew')] }, cards: { total: 14, more: false, rows: [{ card: card('b', 'b') }] },
  }));
  assert.deepEqual(shape(sections), [['set', ['set|sv3pt5'], null, null], ['numbered', ['own|mew|Holofoil|Near Mint|English', 'card|b'], 14, 'all']]);
  assert.equal(sections[1].value, '151');
});

test('Magic lists names, and two slabs of a card stay two rows', () => {
  const magic = (total) => shape(sectionsOf(answer({ game: 'mtg', cards: undefined, names: { total, rows: [{ name: 'Lightning Bolt', printings: 58, have: 4 }] } })));
  assert.deepEqual(magic(1), [['names', ['name|Lightning Bolt'], 1, null]]);
  assert.deepEqual(magic(7), [['names', ['name|Lightning Bolt'], 7, 'all']], 'and says when there are more of them');
  const slab = (entries) => stack('a', { grader: 'PSA', grade: 10, entries });
  const [{ rows }] = sectionsOf(answer({ have: { copies: 2, cards: 1, rows: [slab([9]), slab([8])] } }));
  assert.notEqual(rows[0].id, rows[1].id);
});

test('in All games each game that has something is a section, and its rows say what they are of', () => {
  const ready = { list: { state: 'ready' }, asking: null, error: null };
  const lorcana = answer({ ...ready, game: 'lorcana', q: 'elsa', words: ['elsa'], cards: { total: 9, more: false, rows: ['e1', 'e2', 'e3'].map(id => ({ card: card(id, 'Elsa', { game: 'lorcana' }) })) } });
  const pokemon = answer({ ...ready, q: 'elsa', words: ['elsa'], decks: [{ id: 3, name: 'Elsa' }], places: [{ id: 2, name: 'Elsa box' }] });
  const magic = answer({ ...ready, game: 'mtg', q: 'elsa', cards: undefined, names: { total: 1, rows: [{ name: 'Elsa', printings: 1, have: 0 }] }, sets: [{ id: 'mtg-a', name: 'A' }] });
  const none = answer({ ...ready, game: 'fab', q: 'elsa' });
  const all = across('elsa', [pokemon, magic, lorcana, none]);
  const sections = sectionsOf(all);
  assert.deepEqual(shape(sections), [
    ['game|mtg', ['name|Elsa', 'set|mtg-a'], 1, null],
    ['game|lorcana', ['card|e1', 'card|e2', 'card|e3'], 9, 'all'],
    ['storage', ['deck|3', 'place|2'], null, null],
  ]);
  assert.deepEqual(sections.map(s => s.game), ['mtg', 'lorcana', undefined]);
  assert.deepEqual(sections[1].rows[0].of, { game: 'lorcana', words: ['elsa'], chips: [] });
  assert.equal(all.cards.total, 10);
  assert.equal(foundNothing(all), false);
  assert.equal(foundNothing(across('zz', [none])), true);
  assert.deepEqual(shape(sectionsOf(across('', []), [{ q: 'elsa', have: 0, all: 10 }])), [['recent', ['line|elsa'], null, null]]);

  // Five lines of a game with much, and "See all" for the rest.
  const much = answer({ ...ready, have: { copies: 3, cards: 3, rows: [stack('a'), stack('b')] }, cards: { total: 5, more: false, rows: ['c', 'd', 'e'].map(id => ({ card: card(id, id) })) }, sets: [{ id: 's' }] });
  assert.deepEqual(shape(sectionsOf(across('x', [much])))[0].slice(1), [['own|a|Holofoil|Near Mint|English', 'own|b|Holofoil|Near Mint|English', 'card|c', 'card|d', 'card|e'], 5, null]);
});

test('in All games a game with just what was typed leaves out those with something like it', () => {
  const one = (game, fix, more) => answer({ game, q: 'elza', fix, list: { state: 'ready' }, asking: null, cards: { total: 2, more: false, rows: [] }, ...more });
  const games = (...answers) => across('elza', answers).answers.map(a => a.game);
  assert.deepEqual(games(one('pokemon', { from: 'elza', to: 'elgyem' }), one('mtg', null)), ['mtg']);
  assert.deepEqual(games(one('pokemon', { from: 'a b', to: 'a' }), one('mtg', { from: 'a b', to: 'a c' })), ['mtg'], 'more of the words kept');
  assert.deepEqual(games(one('pokemon', { from: 'elza', to: 'elgyem' }), one('lorcana', { from: 'elza', to: 'elsa' })), ['pokemon', 'lorcana']);
  assert.deepEqual(games(one('pokemon', null, { inside: true }), one('mtg', null), one('fab', null)), ['mtg', 'fab', 'pokemon'], '"angel" is in Tangela too');
  // What is still under way in one of them is under way.
  const state = (...answers) => { const { list, asking, error } = across('x', answers); return [list, asking, error]; };
  assert.deepEqual(state(one('pokemon', null), one('mtg', null, { asking: 'open' }), one('fab', null, { asking: 'running' })), [{ state: 'ready' }, 'running', null]);
  assert.deepEqual(state(one('mtg', null, { list: { state: 'failed' } }), one('fab', null, { list: { state: 'loading' }, error: { code: 'X' } })), [{ state: 'loading', game: 'fab' }, null, { code: 'X' }]);
  assert.deepEqual(state(one('mtg', null, { list: { state: 'none' } }), one('fab', null, { list: { state: 'failed' }, asking: 'open' })), [{ state: 'failed', game: 'fab' }, 'open', null]);
});

test('one of the names found is looked for as a whole, with the filters that were there', () => {
  assert.equal(lineOfName('Lightning Bolt', { q: 'lightning m10', chips: [{ k: 'set', val: 'm10', at: [1] }], bad: [] }), '"Lightning Bolt" m10');
  assert.equal(lineOfName('Goblin Guide', { q: 'goblin', chips: [], bad: [] }), '"Goblin Guide"');
});

test('the empty box shows the last searches and cards in the order they were made', () => {
  const list = [{ q: 'gengar', have: 2, all: 41 }, { id: 'a' }, { id: 'gone' }, { id: 'b' }];
  const sections = sectionsOf({
    game: 'pokemon', q: '', sets: [{ id: 'me1', name: 'New' }],
    recent: [{ card: card('b', 'b'), have: 0, want: null, copy: null }, { card: card('a', 'a'), have: 1, want: null, copy: stack('a') }],
  }, list);
  assert.deepEqual(shape(sections), [['recent', ['line|gengar', 'own|a|Holofoil|Near Mint|English', 'card|b'], null, null], ['newest', ['set|me1'], null, null]]);
});

test('arrow keys stop at both ends', () => {
  const rows = [{ id: 'a' }, { id: 'b' }];
  assert.equal(nextRow(rows, null, 1), 'a');
  assert.equal(nextRow(rows, 'a', 1), 'b');
  assert.equal(nextRow(rows, 'b', 1), 'b');
  assert.equal(nextRow(rows, 'a', -1), 'a');
  assert.equal(nextRow([], 'a', 1), null);
});

test('chips and places in words', () => {
  const say = (chip, game = 'pokemon') => { const { name, value } = chipText(t, chip, game, '€'); return `${name} ${value}`.trim(); };
  assert.equal(say({ k: 'set', val: '151' }), 'finder.chip.set 151');
  assert.equal(say({ k: 'set', val: 'Base', many: 3 }), 'finder.chip.set finder.chip.sets(Base, 3)');
  assert.equal(say({ k: 'fin', val: 'Holofoil' }), 'finder.chip.finish printing.short.holofoil');
  assert.equal(say({ k: 'fin', val: 'Holofoil' }, 'mtg'), 'finder.chip.finish printing.foil');
  assert.equal(say({ k: 'kind', val: 'Blue' }, 'mtg'), 'finder.chip.color Blue');
  assert.equal(say({ k: 'over', val: 20 }), 'finder.chip.over €20');
  assert.equal(say({ k: 'grade', val: 'PSA 10', grader: 'PSA', grade: 10 }), 'finder.chip.grade PSA 10');
  assert.equal(say({ k: 'grade', val: '', grader: null, grade: null }), 'finder.chip.graded');
  assert.equal(say({ k: 'st', val: 'trade' }), 'finder.chip.is.trade');

  const binder = { name: 'Kanto binder', binder: true, page: { idx: 1, label: '' }, slot: 6 };
  assert.equal(placeText(t, null), 'finder.place.none');
  assert.equal(placeText(t, binder), 'Kanto binder, finder.place.page(1), finder.place.slot(6)');
  assert.equal(placeText(t, { ...binder, page: { idx: 1, label: 'Trainers' } }), 'Kanto binder, Trainers, finder.place.slot(6)');
  assert.equal(placeText(t, { name: 'Box', binder: false, page: { idx: 2, label: '' }, slot: 30 }), 'Box, finder.place.row(2), finder.place.card(30)');
  assert.equal(placeText(t, { name: 'Box', binder: false, page: null, slot: null }), 'Box');
  assert.equal(stackPlaceText(t, { place: null, places: 0, unplaced: 1 }, true), 'finder.place.justAdded(finder.place.none)');
  assert.equal(stackPlaceText(t, { place: { name: 'Box' }, places: 3, unplaced: 1 }), 'finder.place.andMore(Box, 2) · finder.place.loose(1)');
});

test('taking a chip or the name out of the line', () => {
  const line = 'charizard "base set" holo price>abc';
  const chips = [{ k: 'set', val: 'Base Set', at: [1] }, { k: 'fin', val: 'Holofoil', at: [2] }];
  assert.equal(withoutChip(line, chips[0]), 'charizard holo price>abc');
  assert.equal(withoutName(line, { chips, bad: [{ at: [3] }] }), '"base set" holo price>abc');
});

test('the choices beside the results edit the line', () => {
  const chips = [{ k: 'set', val: '151', at: [1] }];
  assert.equal(toggleFilter('charizard 151', chips, 'set', '151', true), 'charizard');
  assert.equal(toggleFilter('charizard 151', chips, 'set', 'Obsidian Flames', false), 'charizard 151 set:"Obsidian Flames"');
  assert.equal(toggleFilter('charizard', [], 'rarity', 'Double rare', false), 'charizard rarity:"Double rare"');
  // Having and missing exclude each other; being for trade is another matter.
  const states = [{ k: 'st', val: 'mine', at: [1] }, { k: 'st', val: 'trade', at: [2] }];
  assert.equal(toggleFilter('mew mine trade', states, 'is', 'missing', false), 'mew trade is:missing');
  assert.equal(toggleFilter('mew mine trade', states, 'is', 'mine', true), 'mew trade');
  // One price range at a time.
  const over = [{ k: 'over', val: 5, at: [1] }, { k: 'under', val: 50, at: [2] }];
  assert.equal(toggleFilter('mew price>=5 price<50', over, 'price', { from: 50, to: null }, false), 'mew price>=50');
  assert.equal(toggleFilter('mew price>=5 price<50', over, 'price', { from: 5, to: 50 }, true), 'mew');
  assert.equal(isPriceOn(over, { from: 5, to: 50 }), true);
  assert.equal(isPriceOn(over, { from: 0, to: 5 }), false);
  assert.equal(isPriceOn([], { from: 0, to: 5 }), false);
  // A set typed another way is not the name on the button: pressing takes it out.
  assert.equal(toggleFilter('mew sv3pt5', [{ k: 'set', val: 'Sv3pt5', many: 2, at: [1] }], 'set', '151', true), 'mew');
});

test('choices made faster than they are answered all count', () => {
  // The answer on screen is still that of the line before.
  const read = 'charizard 151 rare';
  const chips = [{ k: 'set', val: '151', at: [1] }, { k: 'rar', val: 'Rare', at: [2] }];
  const one = toggleFilter(read, chips, 'set', '151', true, read);
  assert.equal(one, 'charizard rare');
  assert.equal(toggleFilter(one, chips, 'rarity', 'Rare', true, read), 'charizard');
  const more = toggleFilter(read, chips, 'set', 'Pokémon GO', false, read);
  assert.equal(more, 'charizard 151 rare set:"Pokémon GO"');
  assert.equal(toggleFilter(more, chips, 'set', 'Pokémon GO', true, read), read, 'and out again, not the one before it');
  const mine = toggleFilter('mew', [], 'is', 'mine', false, 'mew');
  assert.equal(toggleFilter(mine, [], 'is', 'missing', false, 'mew'), 'mew is:missing');
  const cheap = toggleFilter('mew', [], 'price', { from: 5, to: 50 }, false, 'mew');
  assert.equal(toggleFilter(cheap, [], 'price', { from: 50, to: null }, false, 'mew'), 'mew price>=50');
});

test('a page of results is called what was looked for', () => {
  assert.equal(lineTitle(t, { words: ['charizard', 'ex'], chips: [] }), 'Charizard ex');
  assert.equal(lineTitle(t, { name: 'Mr. Mime', words: ['mr', 'mime'], chips: [] }), 'Mr. Mime');
  assert.equal(lineTitle(t, { words: [], chips: [{ k: 'set', val: '151' }, { k: 'year', val: '2023' }] }), '151, 2023');
  assert.equal(lineTitle(t, { words: [], chips: [{ k: 'syntax', val: 't:goblin' }, { k: 'syntax', val: 'c:r' }] }), 't:goblin c:r', 'filters as they were typed');
  assert.equal(lineTitle(t, { words: [], chips: [] }), '');
});

test('+ adds what was typed, else Near Mint in the finish the card comes in', () => {
  assert.deepEqual(copyToAdd(card('a', 'a')), { condition: 'Near Mint', printing: 'Normal', language: 'English' });
  assert.equal(copyToAdd(card('a', 'a', { rarity: 'Rare Holo' })).printing, 'Holofoil');
  // A Double rare is a holo only, which its rarity does not say and its prices do.
  assert.equal(copyToAdd(card('a', 'a', { rarity: 'Double rare', price_holofoil: 6.4 })).printing, 'Holofoil');
  assert.equal(copyToAdd(card('a', 'a', { price_normal: 1, price_reverse_holofoil: 2 })).printing, 'Normal');
  const typed = [{ k: 'fin', val: 'Reverse Holofoil' }, { k: 'cond', val: 'Lightly Played' }];
  assert.deepEqual(copyToAdd(card('a', 'a', { language: 'Japanese' }), typed), { condition: 'Lightly Played', printing: 'Reverse Holofoil', language: 'Japanese' });
  assert.equal(copyToAdd({ ...card('a', 'a'), game: 'mtg' }, typed).printing, 'Normal', 'never a finish the game lacks');
});

test('what was searched is kept per game, for one account', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  for (let i = 0; i < 10; i++) remember('me', 'pokemon', { id: `c${i}` }, storage);
  remember('me', 'pokemon', { q: ' Gengar ', have: 2, all: 41 }, storage);
  remember('me', 'pokemon', { q: '   ' }, storage);
  remember('me', 'mtg', { q: 'bolt' }, storage);
  assert.equal(recentOf('me', 'pokemon', storage).length, 8);
  assert.deepEqual(recentShown(recentOf('me', 'pokemon', storage)), [{ q: 'Gengar', have: 2, all: 41 }, { id: 'c9' }, { id: 'c8' }, { id: 'c7' }]);
  remember('me', 'pokemon', { q: 'gengar', have: 3, all: 41 }, storage);
  assert.equal(recentOf('me', 'pokemon', storage).filter(x => x.q).length, 1, 'the same search once');
  assert.deepEqual(recentOf('you', 'pokemon', storage), [], "never another account's");
  remember('you', 'pokemon', { id: 'z' }, storage);
  assert.deepEqual(recentOf('me', 'pokemon', storage), []);
  forgetRecent(storage);
  assert.deepEqual(recentOf('you', 'pokemon', storage), []);
  store.set('bindarr_recent_searches', '{"owner":"me","games":{"pokemon":[null,5,{"q":3}]}}');
  assert.deepEqual(recentOf('me', 'pokemon', storage), []);
});

test('offline, the line is read the same way over the cards at hand', () => {
  const row = (entry_id, name, more = {}) => ({
    entry_id, card_id: `c-${name}`, name, game: 'pokemon', quantity: 1, condition: 'Near Mint', printing: 'Holofoil', language: 'English',
    set_id: 'sv3pt5', set_name: '151', number: '006', types: ['Fire'], rarity: 'Double rare', price_trend: 10, location_id: null, tag_ids: [], ...more,
  });
  const box = openOffline([
    row(1, 'Charizard ex', { location_id: 5 }), row(2, 'Charizard ex'), row(3, 'Charizard ex', { condition: 'Lightly Played', price_trend: 4 }),
    row(4, 'Gengar', { number: '094', types: ['Psychic'], is_trade: 1, tag_ids: [9], printing: 'Reverse Holofoil' }),
    row(5, 'Gyarados', { set_id: 'base1', set_name: 'Base Set', number: '6', grader: 'PSA', grade: 8 }),
    row(6, 'Sol Ring', { game: 'mtg' }),
  ], { game: 'pokemon', locations: [{ id: 5, name: 'Kanto binder', type: 'Binder' }], tags: [{ id: 9, name: 'grail' }] });
  const names = (q) => { const r = box.find(q); return r.have.rows.map(s => `${s.card.name} x${s.qty}`); };
  assert.equal(box.size, 5);
  assert.deepEqual(names('g'), ['Gengar x1', 'Gyarados x1']);
  assert.deepEqual(names('charizard'), ['Charizard ex x2', 'Charizard ex x1']);
  assert.deepEqual(names('charizard lp'), ['Charizard ex x1']);
  assert.deepEqual(names('sol ring'), [], 'the other game stays out');
  assert.deepEqual(names('6'), ['Charizard ex x2', 'Charizard ex x1', 'Gyarados x1']);
  assert.deepEqual(names('151 psychic'), ['Gengar x1']);
  assert.deepEqual(names('in kanto'), ['Charizard ex x1']);
  assert.deepEqual(names('tag:grail'), ['Gengar x1']);
  assert.deepEqual(names('is:trade'), ['Gengar x1']);
  assert.deepEqual(names('psa 8'), ['Gyarados x1']);
  assert.deepEqual(names('over 5 fire'), ['Charizard ex x2', 'Gyarados x1']);
  assert.deepEqual(names('duplicates'), ['Charizard ex x2', 'Charizard ex x1']);
  assert.deepEqual(names('qty>=3'), ['Charizard ex x2', 'Charizard ex x1']);
  const r = box.find('charzard');
  assert.deepEqual([r.fix.from, r.fix.to, r.have.copies], ['charzard', 'charizard', 3]);
  assert.deepEqual(box.find('gengar price>abc').bad.map(b => b.code), ['invalidPrice']);
  const [first] = box.find('charizard').have.rows;
  assert.deepEqual([first.place.name, first.place.binder, first.places, first.unplaced, first.entries, first.card.id], ['Kanto binder', true, 1, 1, [2, 1], 'c-Charizard ex']);
  assert.equal(sectionsOf(box.find('charizard'))[0].key, 'have');
});

test('the demo finds its own sample cards, and has no others to offer', () => {
  const sample = (name) => JSON.parse(readFileSync(new URL(`../demo/fixtures/${name}.json`, import.meta.url)));
  const ask = (path, params) => demoFind(path, new URLSearchParams(params), { collection: sample('collection'), locations: sample('locations') });
  const typed = ask('/api/find', { game: 'pokemon', q: 'geng' });
  assert.deepEqual([typed.offline, typed.have.rows[0].card.name], [false, 'Gengar']);
  const page = ask('/api/find/all', { game: 'pokemon', q: 'geng', scope: 'all' });
  assert.deepEqual([page.total, page.unit, page.totals.all], [page.rows.length, 'cards', page.totals.mine]);
  assert.equal(ask('/api/find/all', { game: 'pokemon', q: 'geng', scope: 'wanted' }).total, 0);
  assert.deepEqual(ask('/api/find/elsewhere', { q: 'geng', games: 'mtg,pokemon' }).games.map(g => g.game), ['pokemon']);
  assert.equal(ask('/api/find/printings', { game: 'mtg', name: 'Sol Ring' }), null);
});
