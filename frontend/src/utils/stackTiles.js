// Stacked tiles: several collection rows (one per physical copy) drawn as one
// card with one number on it. Each tile carries `member_ids`, the entry ids of
// every row it stands for, because the card popup edits that stack: it shows the
// copies inside it, and every edit names the rows it is for. Without them the
// server could only guess at the tile, and guessed a different group — a x5 tile
// of 3 Near Mint + 2 Lightly Played set to 4 came out at six.
//
// The first row of a group is the one the tile shows; the rest add to its
// quantity. What the tile cannot show as one badge it counts instead
// (`stack` below), so a x4 holding one foil says so rather than wearing the
// first copy's finish for all four.

// The collection view: by card, never mixing a slab with raw copies (or two
// grades), nor two languages of one printing; optionally split by condition
// and/or printing too.
function collectionStackKey(item, { byCondition = false, byPrinting = false } = {}) {
  const grader = item.grader && item.grader !== 'Raw' ? `${item.grader}:${item.grade ?? ''}` : 'raw';
  let key = `${item.card_id}|${item.language || 'English'}|${grader}`;
  if (byCondition) key += `|${item.condition}`;
  if (byPrinting) key += `|${item.printing}`;
  return key;
}

// "Duplicates only" (#164): a predicate for rows of a card owned more than once,
// counted across all of `rows` (pass the whole collection, not a filtered view,
// so a second copy elsewhere still counts) and grouped like the stacked tiles,
// so splitting by condition or printing narrows what counts as the same card.
export function duplicateRowFilter(rows, options = {}) {
  const copies = stackCounts(rows, options);
  return (item) => (copies.get(collectionStackKey(item, options)) || 0) > 1;
}

// How many copies each stack holds, over all of `rows`: what "quantity at least
// N" and the qty: search term compare against.
export function stackCounts(rows, options = {}) {
  const copies = new Map();
  for (const item of rows) {
    const key = collectionStackKey(item, options);
    copies.set(key, (copies.get(key) || 0) + (Number(item.quantity) || 1));
  }
  return copies;
}
export const stackKeyOf = collectionStackKey;

const tally = (counts, value, n) => { counts[value] = (counts[value] || 0) + n; };

// What a tile holds, for the badges it cannot draw as one: how many copies of
// each finish and condition, how many are for trade or favourites, and whether
// finish or condition differ inside it.
function summarize(tile, item) {
  const n = Number(item.quantity) || 1;
  const s = tile.stack;
  tally(s.printings, item.printing || 'Normal', n);
  tally(s.conditions, item.condition || 'Near Mint', n);
  s.paid += (Number(item.purchase_price) || 0) * n;
  s.value += (Number(item.price_trend) || 0) * n;
  if (Number(item.purchase_price) > 0) {
    s.pricedPaid += n;
    s.pricedValue += (Number(item.price_trend) || 0) * n;
  }
  if (Number(item.is_trade)) s.trade += n;
  if (Number(item.favorite)) s.favorite += n;
  for (const flag of ['signed', 'altered', 'misprint', 'proxy']) if (Number(item[flag])) s.flags[flag] = (s.flags[flag] || 0) + n;
  s.mixedPrinting = Object.keys(s.printings).length > 1;
  s.mixedCondition = Object.keys(s.conditions).length > 1;
}

export function stackCollectionRows(rows, { byCondition = false, byPrinting = false } = {}) {
  const tiles = new Map();
  const rowsOf = new Map();
  for (const item of rows) {
    const key = collectionStackKey(item, { byCondition, byPrinting });
    let tile = tiles.get(key);
    if (!tile) {
      tile = {
        ...item,
        quantity: 0,
        member_ids: [],
        stack: { printings: {}, conditions: {}, trade: 0, favorite: 0, flags: {}, mixedPrinting: false, mixedCondition: false, paid: 0, value: 0, pricedPaid: 0, pricedValue: 0 },
      };
      tiles.set(key, tile);
    }
    tile.quantity += Number(item.quantity) || 1;
    tile.member_ids.push(item.entry_id);
    summarize(tile, item);
    if (!rowsOf.has(tile)) rowsOf.set(tile, []);
    rowsOf.get(tile).push(item);
  }
  // A mixed stack is drawn as most of its copies are (finish, condition, price),
  // with the rest counted on a badge; `dominantId` is a copy that looks like the
  // most of them, which "one more like these" copies.
  for (const [tile, members] of rowsOf) {
    const s = tile.stack;
    const top = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const printing = top(s.printings);
    const condition = top(s.conditions);
    const dominant = members.find(m => (m.printing || 'Normal') === printing && (m.condition || 'Near Mint') === condition)
      || members.find(m => (m.printing || 'Normal') === printing) || members[0];
    s.dominantId = dominant.entry_id;
    s.dominantPrinting = printing;
    s.dominantCondition = condition;
    s.dominantPrice = dominant.price_trend;
  }
  return Array.from(tiles.values());
}

// The finishes a mixed tile holds besides its most common one, for its badge:
// "x4 · 1 foil" is [{ printing: 'Holofoil', count: 1 }].
export function stackExtras(stack) {
  if (!stack || !stack.mixedPrinting) return [];
  const main = stack.dominantPrinting || Object.entries(stack.printings).sort((a, b) => b[1] - a[1])[0][0];
  return Object.entries(stack.printings).filter(([p]) => p !== main).sort((a, b) => b[1] - a[1])
    .map(([printing, count]) => ({ printing, count }));
}

// The copies of one stack (full rows, as the card popup reads them) grouped by
// everything that tells two copies apart: finish, condition, language, grade,
// flags, trade and favourite marks, and where they are. Largest group first.
// Each group is { key, ids, count, sample } with `sample` one of its rows.
export const COPY_GROUP_FIELDS = [
  'printing', 'condition', 'language', 'grader', 'grade', 'location_id', 'compartment_id',
  'is_trade', 'favorite', 'signed', 'altered', 'misprint', 'proxy',
];
export function groupCopies(copies) {
  const groups = new Map();
  for (const copy of copies || []) {
    const key = COPY_GROUP_FIELDS.map(f => String(copy[f] ?? '')).join('|');
    if (!groups.has(key)) groups.set(key, { key, ids: [], count: 0, sample: copy });
    const group = groups.get(key);
    group.ids.push(copy.entry_id ?? copy.id);
    group.count += Number(copy.quantity) || 1;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

// For each field, whether the copies disagree on it: what an edit form over
// several copies shows as "Mixed" rather than as one of their values.
export function mixedFields(copies, fields) {
  const out = [];
  for (const field of fields) {
    const values = new Set((copies || []).map(c => String(c[field] ?? '')));
    if (values.size > 1) out.push(field);
  }
  return out;
}

// Copies past a playset: for each card (printing and language), the copies after
// the `playset(game)` best ones. Best is a slab, then the better condition, then a
// copy already filed, then the oldest; the rest are the spares a collector would
// trade away. Returns the set of spare entry ids among `rows`.
const CONDITION_RANK = { 'Near Mint': 0, 'Lightly Played': 1, 'Moderately Played': 2, 'Heavily Played': 3, 'Damaged': 4 };
export function spareCopyIds(rows, playset) {
  const byCard = new Map();
  for (const row of rows || []) {
    const key = `${row.card_id}|${row.language || 'English'}`;
    if (!byCard.has(key)) byCard.set(key, []);
    byCard.get(key).push(row);
  }
  const spares = new Set();
  for (const copies of byCard.values()) {
    const keep = Math.max(0, Number(playset(copies[0].game)) || 0);
    if (copies.length <= keep) continue;
    const ranked = [...copies].sort((a, b) =>
      ((b.grader && b.grader !== 'Raw') ? 1 : 0) - ((a.grader && a.grader !== 'Raw') ? 1 : 0)
      || (CONDITION_RANK[a.condition] ?? 5) - (CONDITION_RANK[b.condition] ?? 5)
      || (a.location_id ? 0 : 1) - (b.location_id ? 0 : 1)
      || String(a.added_at || '').localeCompare(String(b.added_at || ''))
      || (a.entry_id - b.entry_id));
    for (const row of ranked.slice(keep)) spares.add(row.entry_id);
  }
  return spares;
}

// The shared page's tiles: copies alike are one tile that says how many. A row of a
// collection is one copy, so "Quantity" can only be ordered once they are added up.
export function mergeAlike(rows, { byCondition = false, byPrinting = false, mostFirst = false } = {}) {
  const tiles = new Map();
  for (const item of rows) {
    let key = String(item.card_id);
    if (byCondition) key += `|${item.condition}`;
    if (byPrinting) key += `|${item.printing}`;
    const held = tiles.get(key);
    if (held) held.quantity = (held.quantity || 1) + (item.quantity || 1);
    else tiles.set(key, { ...item });
  }
  const list = [...tiles.values()];
  return mostFirst ? list.sort((a, b) => (b.quantity || 1) - (a.quantity || 1)) : list;
}

// A binder page on a stacking container: copies of the same card share a
// pocket, keyed the way the server counts occupancy there (card, printing and
// language; not condition). The first copy holds the slot and the rest ride
// along in its quantity, so the page lays out from stacks rather than from rows.
export function stackPocketCards(cards) {
  const stacks = new Map();
  for (const card of cards) {
    const key = `${card.card_id}|${card.printing || 'Normal'}|${card.language || 'English'}`;
    const held = stacks.get(key);
    if (!held) {
      stacks.set(key, { ...card, quantity: card.quantity || 1, member_ids: [card.entry_id] });
      continue;
    }
    held.quantity += card.quantity || 1;
    held.member_ids.push(card.entry_id);
    // Whichever copy is actually filed decides where the stack sits; an unplaced
    // one joining it must not drag the pocket back to "no position".
    if (!(held.position > 0) && card.position > 0) held.position = card.position;
  }
  return Array.from(stacks.values());
}
