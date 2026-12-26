// What a list pasted into an existing deck would do to it. Only the user's own cards
// go in, found by their exact name (never the first thing a search turns up), and
// the whole list is read in two queries, however long it is.
const db = require('../db');
const { loadRules } = require('./deckRules');
const { parseDecklist } = require('./csvMappers');
const { nameSpellings } = require('../../../shared/decklist.mjs');

// One spelling of a name: case, accents and punctuation aside. Symbols stay, being
// part of some names, and so do the marks of other scripts (Japanese dakuten).
const fold = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{S}]+/gu, ' ').trim();

// A line that is a card's code and nothing else, as One Piece and Gundam apps write.
const CARD_CODE = /^[a-z]{1,4}\d*-\d+$/i;

// A lookup of the owned cards a parsed line can mean.
function finder(owned, game, rules) {
  const add = (map, key, card) => {
    if (!key) return;
    const list = map.get(key);
    if (!list) map.set(key, [card]);
    else if (!list.includes(card)) list.push(card);
  };
  const byName = new Map();
  const byFace = new Map();
  const byCode = new Map();
  const byRift = new Map();
  for (const card of owned) {
    for (const name of [card.name, card.printed_name]) {
      add(byName, fold(name), card);
      // A double-faced card is also called by its front face alone.
      const [front, back] = String(name || '').split(' // ');
      if (back) add(byFace, fold(front), card);
    }
    add(byCode, fold(card.number), card);
    if (game === 'riftbound') add(byRift, fold(rules.riftboundName(card.name)), card);
  }
  // Riftbound: "Vex - Gloomist (Alternate Art)" is still Vex, the plain printing first.
  const suffixed = (card) => (card.name.endsWith(')') ? 1 : 0);
  return (line) => {
    const spellings = nameSpellings(line.name, game).map(fold);
    const of = (map) => [...new Set(spellings.flatMap(key => map.get(key) || []))];
    let found = of(byName);
    if (!found.length) found = of(byFace);
    if (!found.length && game === 'riftbound') {
      found = [...(byRift.get(fold(rules.riftboundName(line.name))) || [])].sort((a, b) => suffixed(a) - suffixed(b));
    }
    if (!found.length && CARD_CODE.test(line.name)) found = byCode.get(fold(line.name)) || [];
    if (!line.set_code || !line.collector_number) return found;
    // The printing the line names, where it is one of them.
    const set = String(line.set_code).toLowerCase();
    const number = String(line.collector_number).toLowerCase();
    const printing = found.filter(c => [c.set_id, c.ptcgo_code].some(s => String(s || '').toLowerCase() === set)
      && String(c.number || '').toLowerCase() === number);
    return printing.length ? printing : found;
  };
}

// One line of the answer per card and board:
//   { name, board, commander, requested, card_id, card_name, owned, in_deck, added, set }
// `added` is the card's count in that board once the list is added to what is there,
// `set` once its count is the list's instead. Both stop at the copies owned and at
// the format's copy limit, so that the deck takes what is sent.
function planImport({ lines, owned, deckRows, game, format, anyPrinting, rules }) {
  const find = finder(owned, game, rules);
  const same = (a, b) => rules.sameCard(a, b, game, anyPrinting);
  const sum = (list) => list.reduce((n, row) => n + row.quantity, 0);
  const ownedOf = (card) => sum(owned.filter(o => same(card, o)));
  const usedOf = (card) => sum(deckRows.filter(r => same(card, r)));
  const inRow = (card, board) => sum(deckRows.filter(r => r.card_id === card.card_id && r.board === board));

  const out = new Map();
  for (const line of lines) {
    // The printing with most copies to spare, then the one the deck already lists.
    const card = find(line)
      .map(c => ({ c, spare: ownedOf(c) - usedOf(c), listed: inRow(c, line.board) }))
      .sort((a, b) => b.spare - a.spare || b.listed - a.listed)
      .map(x => x.c)[0] || null;
    const key = `${line.board} ${card ? card.card_id : `?${fold(line.name)}`}`;
    const entry = out.get(key);
    if (entry) {
      entry.requested += line.quantity;
      entry.commander = entry.commander || line.commander;
    } else {
      out.set(key, { name: line.name, board: line.board, commander: line.commander, requested: line.quantity, card });
    }
  }

  const limitOf = rules.rulesFor(game, format);
  const entries = [...out.values()];
  // How many more copies each line may take, the lines before it having had theirs.
  // With `replace`, a line that asks for fewer than are there frees the rest first.
  const counts = (replace) => {
    const taken = [];
    if (replace) {
      for (const e of entries) {
        if (e.card && e.requested < inRow(e.card, e.board)) taken.push({ ...e.card, quantity: e.requested - inRow(e.card, e.board) });
      }
    }
    return entries.map(({ card, board, requested }) => {
      if (!card) return 0;
      const have = inRow(card, board);
      if (replace && requested <= have) return requested;
      const key = rules.copyKey(card, game);
      const sharing = (list) => list.filter(r => rules.copyKey(r, game) === key);
      const room = Math.max(0, Math.min(
        ownedOf(card) - usedOf(card) - sum(taken.filter(r => same(card, r))),
        rules.copyLimit(card, limitOf) - sum(sharing(deckRows)) - sum(sharing(taken)),
      ));
      const more = Math.min(replace ? requested - have : requested, room);
      taken.push({ ...card, quantity: more });
      return have + more;
    });
  };
  const added = counts(false);
  const set = counts(true);

  return entries.map(({ card, ...line }, i) => ({
    ...line,
    card_id: card ? card.card_id : null,
    card_name: card ? card.printed_name || card.name : null,
    owned: card ? ownedOf(card) : 0,
    in_deck: card ? inRow(card, line.board) : 0,
    added: added[i],
    set: set[i],
  }));
}

const COLUMNS = `cc.id AS card_id, cc.name, cc.printed_name, cc.set_id, cc.number, cc.oracle_id, cc.supertype, cc.subtypes, cc.oracle_text`;

async function matchImport(deck, text, userId) {
  const game = deck.game || 'pokemon';
  const rules = await loadRules();
  const lines = parseDecklist(text).filter(p => p.board && p.quantity > 0);
  const owned = await db.all(
    `SELECT ${COLUMNS}, (SELECT ptcgo_code FROM sets WHERE id = cc.set_id AND cc.game = 'pokemon') AS ptcgo_code,
            SUM(c.quantity) AS quantity
       FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.list_type = 'collection' AND cc.game = ?
      GROUP BY cc.id ORDER BY cc.rowid`,
    [userId, game]
  );
  const deckRows = await db.all(
    `SELECT ${COLUMNS}, dc.board, dc.quantity FROM deck_cards dc JOIN card_cache cc ON cc.id = dc.card_id WHERE dc.deck_id = ?`,
    [deck.id]
  );
  const anyPrinting = !!deck.any_printing && rules.supportsAnyPrinting(game);
  return planImport({ lines, owned, deckRows, game, format: deck.format, anyPrinting, rules });
}

module.exports = { matchImport, planImport };
