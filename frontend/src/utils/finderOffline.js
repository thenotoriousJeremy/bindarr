// The search box without a connection: the user's own cards, from the copy of the
// collection the service worker keeps (utils/swPolicy.js). The line is read exactly as
// the server reads it (shared/cardFind.mjs, backend/src/finder); what needs the server
// is every card they do not own.
import { INSIDE, fold, numberKey, compareNumbers, createNameIndex, parseLine, sameReading } from '../../../shared/cardFind.mjs';
import { compileFilter } from '../../../shared/scryfallQuery.mjs';
import { finishesOf } from './addFlow.js';
import { CONDITIONS, isBinderType } from './cardOptions.js';
import { LANGUAGES, setCode } from './languages.js';

const READINGS = [{}, { filters: true }, { setNumbers: false }, { filters: true, setNumbers: false }];
const graded = (row) => row.grader && row.grader !== 'Raw';
const setOf = (row) => String(setCode(row) || '').toLowerCase();
const listOf = (value) => (Array.isArray(value) ? value : []);

// Open the game's rows of the collection (GET /collection?fields=grid) for searching.
// `locations` and `tags` name what a row has only the id of. The answer of find(q) has
// the shape of GET /api/find's, page(q)'s that of GET /api/find/all's.
export function openOffline(rows, { game, locations = [], tags = [] } = {}) {
  const own = rows.filter(r => r.game === game);
  const index = createNameIndex();
  const sets = new Map();
  const kinds = new Map();
  const rarities = new Map();
  const kept = own.map((row) => {
    const entry = index.add(row.name, [row.printed_name].filter(Boolean));
    const set = setOf(row);
    if (set && !sets.has(set)) sets.set(set, { id: set, name: row.set_name || set, key: fold(row.set_name || set), codes: [set], ids: [set] });
    for (const kind of listOf(row.types)) kinds.set(fold(kind), { value: kind, label: kind });
    if (row.rarity) rarities.set(fold(row.rarity), [...new Set([...(rarities.get(fold(row.rarity)) || []), row.rarity])]);
    const key = numberKey(row.number);
    return { row, entry, set, key, tail: /-[a-z]*(\d+[a-z]?)$/.exec(key)?.[1] };
  });
  const named = (list) => list.map(x => ({ id: x.id, name: x.name, type: x.type, key: fold(x.name) })).filter(x => x.key);
  const places = named(locations);
  const placeOf = new Map(places.map(p => [p.id, p]));
  const tagNames = new Map(tags.map(x => [x.id, x.name]));
  const ctx = {
    isWord: index.isWord, isWholeWord: index.isWholeWord, isPhrase: index.isPhrase, isName: index.isName,
    sets: [...sets.values()], places, tags: named(tags), kinds, rarities, finishes: finishesOf(game), years: () => [],
  };
  const copiesOf = new Map();
  for (const row of own) copiesOf.set(row.card_id, (copiesOf.get(row.card_id) || 0) + (row.quantity || 1));

  const TESTS = {
    set: ({ v }) => x => v.ids.includes(x.set),
    fin: ({ v }) => ({ row }) => (row.printing || 'Normal') === v,
    cond: ({ v }) => ({ row }) => (row.condition || 'Near Mint') === v,
    lang: ({ v }) => ({ row }) => v.includes(row.language || 'English'),
    kind: ({ v }) => ({ row }) => (v === '' ? !listOf(row.types).length : v === '*' ? listOf(row.types).length > 1 : listOf(row.types).includes(v)),
    rar: ({ v }) => ({ row }) => v.includes(row.rarity),
    over: ({ v, equal }) => ({ row }) => row.price_trend > v || (equal && row.price_trend === v),
    under: ({ v, equal }) => ({ row }) => row.price_trend > 0 && (row.price_trend < v || (equal && row.price_trend === v)),
    loc: ({ v }) => ({ row }) => v.includes(row.location_id),
    tag: ({ v }) => ({ row }) => listOf(row.tag_ids).some(id => v.includes(id)),
    grade: ({ v }) => ({ row }) => graded(row) && (!v.grader || row.grader === v.grader) && (v.grade == null || Number(row.grade) === v.grade),
    // What is missing or wanted is a question about cards this list does not have.
    st: ({ v }) => ({ row }) => (v === 'mine' || (v === 'trade' && !!row.is_trade) || (v === 'fav' && !!row.favorite) || (v === 'dupes' && copiesOf.get(row.card_id) > 1)),
    syntax: ({ v }) => {
      const matches = compileFilter(v, { languages: LANGUAGES, collection: true });
      return ({ row }) => matches({
        ...row, stack_count: copiesOf.get(row.card_id), location_name: placeOf.get(row.location_id)?.name || '',
        tag_names: listOf(row.tag_ids).map(id => tagNames.get(id)).filter(Boolean),
      });
    },
  };

  // The copies one reading of the line means, best name first.
  function run(reading) {
    const names = reading.words.length ? new Map(index.match(reading.words, reading.exact).map(n => [n.entry, n.rank])) : null;
    const tests = [];
    for (const chip of [...reading.chips]) {
      if (chip.k === 'no' || !TESTS[chip.k]) continue;
      try {
        tests.push(TESTS[chip.k](chip));
      } catch (e) {
        if (e.name !== 'QuerySyntaxError') throw e;
        reading.bad.push({ text: chip.val, at: chip.at, code: e.code, params: e.params || {} });
        reading.chips.splice(reading.chips.indexOf(chip), 1);
      }
    }
    if (!names && !reading.chips.length) return [];
    let found = kept.filter(x => (!names || names.has(x.entry)) && tests.every(test => test(x)));
    const numbers = reading.chips.filter(c => c.k === 'no');
    if (numbers.length) {
      const exactly = found.filter(x => numbers.some(c => x.key === c.v || x.tail === c.v || (c.inSet && x.key === c.inSet.v && c.inSet.ids.includes(x.set))));
      found = exactly.length ? exactly : found.filter(x => numbers.some(c => x.key.startsWith(c.v) || x.tail?.startsWith(c.v)));
    }
    return found.map(x => ({ ...x, rank: names ? names.get(x.entry) : 0 }));
  }

  // Copies that are the same thing in the hand, as one line with a count.
  function stack(found) {
    const byKey = new Map();
    for (const { row, rank, set } of found) {
      const key = [row.card_id, row.printing, row.condition, row.language, ...(graded(row) ? [row.grader, row.grade, row.entry_id] : [])].join('|');
      let one = byKey.get(key);
      if (!one) {
        byKey.set(key, one = {
          card: { ...row, id: row.card_id }, qty: 0, finish: row.printing || 'Normal', condition: row.condition || 'Near Mint', language: row.language || 'English',
          ...(graded(row) ? { grader: row.grader, grade: row.grade } : {}), entries: [], rows: [], trade: false, favorite: false, places: 0, unplaced: 0, at: new Map(), rank, set,
        });
      }
      one.qty += row.quantity || 1;
      one.entries.push(row.entry_id);
      one.rows.push({ ...row, location_name: placeOf.get(row.location_id)?.name }); // to open them with: the server cannot be asked
      one.trade = one.trade || !!row.is_trade;
      one.favorite = one.favorite || !!row.favorite;
      if (row.location_id == null) one.unplaced++; else one.at.set(row.location_id, Math.max(one.at.get(row.location_id) || 0, row.entry_id));
    }
    return [...byKey.values()]
      // By name, where the server puts the newest set first: a copy has no set date.
      .sort((a, b) => a.rank - b.rank || (a.card.name < b.card.name ? -1 : a.card.name > b.card.name ? 1 : 0)
        || (a.set < b.set ? -1 : a.set > b.set ? 1 : 0) || compareNumbers(a.card.number, b.card.number)
        || CONDITIONS.indexOf(a.condition) - CONDITIONS.indexOf(b.condition) || (a.finish < b.finish ? -1 : 1))
      .map((one) => {
        const [first] = [...one.at].sort((a, b) => b[1] - a[1]);
        const place = first && placeOf.get(first[0]);
        return {
          ...one, entries: one.entries.sort((a, b) => b - a), places: one.at.size,
          place: place ? { id: place.id, name: place.name, type: place.type, binder: isBinderType(place.type), page: null, slot: null } : null,
        };
      });
  }

  function find(q, { have = 30 } = {}) {
    const line = String(q || '').slice(0, 200);
    const seen = [];
    let reading = null;
    let found = [];
    let fix = null;
    for (const options of READINGS) {
      const next = parseLine(line, ctx, options);
      if (seen.some(r => sameReading(r, next))) continue;
      seen.push(next);
      found = run(next);
      if (found.length || !reading) reading = next;
      if (found.length) break;
    }
    if (!found.length && reading.words.length) {
      for (const words of index.corrected(reading.words).slice(0, 4)) {
        found = run({ ...reading, words });
        if (found.length) { fix = { from: reading.words.join(' '), to: words.join(' '), line: words.join(' ') }; reading = { ...reading, words }; break; }
      }
    }
    const stacks = stack(found);
    return {
      game, q: line, offline: true, words: reading.words,
      chips: reading.chips.map(({ k, val, at, many, v }) => ({ k, val, at, ...(many ? { many } : {}), ...(k === 'grade' ? v : {}) })),
      bad: reading.bad, also: reading.also, fix, list: { state: 'ready', cards: own.length }, hints: [], inside: found[0]?.rank === INSIDE,
      have: { copies: stacks.reduce((n, s) => n + s.qty, 0), cards: new Set(stacks.map(s => s.card.id)).size, rows: stacks.slice(0, have) },
      cards: { total: 0, more: false, rows: [] }, sets: [], places: [], decks: [], recent: [], asking: null, error: null,
    };
  }

  // The results page, as GET /api/find/all answers it: all of them at once.
  function page(q) {
    const found = find(q, { have: 1000 });
    const { copies, cards, rows } = found.have;
    return { ...found, scope: 'mine', rows, total: rows.length, unit: 'cards', totals: { all: cards, mine: rows.length, cards, copies, wanted: 0 }, facets: null };
  }

  return { find, page, size: own.length };
}
