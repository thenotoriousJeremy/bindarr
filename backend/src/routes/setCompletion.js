// Per-set completion: every card in a set, owned or not.
//
// GET /api/set-completion?set=<id>[&game=][&lang=][&refresh=1]
//   The set's full card list (setListing.js, cached), each card marked with the
//   copies the user owns, plus a completion summary and the value of what is
//   missing. `game` and `lang` may be left out when the set is one the user owns
//   cards from — the dashboard's set-progress list links here with a set id only.
// GET /api/set-completion/sets[?game=]
//   The sets the user owns cards from, most-collected first, for the set picker.
// GET /api/set-completion/started?game=|games=a,b
//   Those sets with how far along each is, the furthest first, three pictures of the
//   user's cards in it, and for the first three that are not complete what the missing
//   cards come to, where the set's list is stored already.
// POST /api/set-completion/remove { card_id, printing? }
//   One copy of a card of the set taken away, for the − on the set view, which
//   knows cards rather than the user's entry ids. Into the trash, so the answer's
//   trash_batch is the toast's Undo.
const express = require('express');
const db = require('../db');
const setListing = require('../setListing');
const languages = require('../utils/languages');
const games = require('../utils/games');
const { buildCompletion, copiesToRemove } = require('../utils/setCompletion');
const { trashEntries } = require('../utils/collectionTrash');
const { PRINTINGS } = require('../../../shared/copyAttributes.mjs');
const { setCompletionProgress } = require('../utils/setProgress');
const { ownedCopies } = require('../utils/ownedCopies');
const { route } = require('../utils/route');

const router = express.Router();

// Provider set ids are short and plain: sv01, sv03.5, swsh12pt5tg, mtg-fdn,
// lorcana-1, pokemontcgapi-SV1. Anything else is refused before it reaches a URL.
const SET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const CARD_COLUMNS = `id, name, printed_name, number, supertype, rarity, image_url, image_url_back, language, set_id, set_name,
  price_trend, price_normal, price_holofoil, price_reverse_holofoil, price_1st_edition, price_currency,
  price_source, tcgplayer_product_id,
  -- What the page's filters and its search syntax read, as on the Cards page.
  types, subtypes, cmc, color_identity, type_line, oracle_text, mana_cost, power, toughness, loyalty, keywords,
  -- How it lies, and what its panel says of one nobody owns.
  orientation, artist, card_text, attributes`;

async function cardRows(ids) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    rows.push(...await db.all(
      `SELECT ${CARD_COLUMNS} FROM card_cache WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk
    ));
  }
  return rows;
}

// The language most of the user's copies of a set are in. Only matters for
// Pokémon, whose non-English sets are separate sets with their own ids.
function dominantLanguage(rows) {
  const counts = new Map();
  for (const r of rows) counts.set(r.language, (counts.get(r.language) || 0) + 1);
  let best = null;
  for (const [lang, n] of counts) if (!best || n > best.n) best = { lang, n };
  return best ? best.lang : 'English';
}

// The user's copies of a set, and the cards on any of their wishlists (the lists of
// kind 'wishlist', routes/lists.js: marked, not counted). Pokémon reads every
// row of the game and lets buildCompletion match the set by id or name, so
// cards filed under the other provider's numbering of the same set still
// count; Magic and Lorcana codes are the same everywhere, so SQL narrows them.
async function copiesOf(userId, game, setId) {
  const narrow = game === 'pokemon' ? '' : 'AND LOWER(cc.set_id) = LOWER(?)';
  const params = game === 'pokemon' ? [userId, game] : [userId, game, setId];
  return {
    owned: await db.all(
      `SELECT c.id, c.card_id, c.quantity, c.printing, cc.name, cc.set_id, cc.set_name, cc.number
         FROM collection c JOIN card_cache cc ON cc.id = c.card_id
        WHERE c.user_id = ? AND c.list_type = 'collection' AND cc.game = ? ${narrow}`, params),
    wanted: await db.all(
      `SELECT i.card_id, cc.name, cc.set_id, cc.set_name, cc.number
         FROM card_list_items i JOIN card_lists l ON l.id = i.list_id JOIN card_cache cc ON cc.id = i.card_id
        WHERE l.user_id = ? AND l.kind = 'wishlist' AND cc.game = ? ${narrow}`, params),
  };
}

// Display metadata the listing did not carry, from the `sets` table — which keys
// Magic sets as mtg-<code> while card_cache stores the bare code.
async function setRow(game, setId) {
  const id = game === 'mtg' ? `mtg-${setId}` : setId;
  return db.get(
    `SELECT id, name, series, printed_total, total, release_date, symbol_url, logo_url
       FROM sets WHERE game = ? AND (LOWER(id) = LOWER(?) OR LOWER(ptcgo_code) = LOWER(?))
      ORDER BY (LOWER(id) = LOWER(?)) DESC LIMIT 1`,
    [game, id, setId, id]
  );
}

router.get('/', async (req, res) => {
  const setId = String(req.query.set || '').trim();
  if (!SET_ID.test(setId)) return res.status(400).json({ error: 'A valid set id is required' });
  let game = req.query.game ? String(req.query.game).toLowerCase() : null;
  if (game && !setListing.supports(game)) return res.status(400).json({ error: `Bindarr has no set lists for ${game}` });

  try {
    // The user's own copies of this set id, which also answer what game and
    // language a bare dashboard link means.
    const mine = await db.all(
      `SELECT cc.game, cc.language, cc.set_name FROM collection c JOIN card_cache cc ON cc.id = c.card_id
        WHERE c.user_id = ? AND LOWER(cc.set_id) = LOWER(?) ${game ? 'AND cc.game = ?' : ''} LIMIT 500`,
      game ? [req.user.id, setId, game] : [req.user.id, setId]
    );
    // Failing that, the prefix the sets table gives the ids of most games.
    if (!game) game = mine.length ? mine[0].game : games.GAMES.find(g => setId.toLowerCase().startsWith(`${g.value}-`))?.value || null;
    if (!game || !setListing.supports(game)) {
      return res.status(400).json({ error: `Which game is this set from? Pass game= one of: ${Object.keys(setListing.LISTERS).join(', ')}.` });
    }
    const lang = req.query.lang
      ? languages.toCode(req.query.lang)
      : (game === 'pokemon' ? languages.toCode(dominantLanguage(mine.filter(r => r.game === game))) : 'en');

    const listing = await setListing.getListing(game, setId, lang, {
      refresh: req.query.refresh === '1',
      name: mine.length ? mine[0].set_name : null,
    });
    if (!listing) return res.status(404).json({ error: 'The card database has no cards for this set' });

    const rows = await cardRows(listing.ids);
    const byId = new Map(rows.map(r => [r.id, r]));
    const cards = listing.ids.map(id => byId.get(id)).filter(Boolean);
    const meta = await setRow(game, listing.set.id) || {};
    const set = {
      ...meta,
      ...Object.fromEntries(Object.entries(listing.set).filter(([, v]) => v != null && v !== '')),
      id: listing.set.id,
      name: listing.set.name || meta.name || (cards[0] && cards[0].set_name) || listing.set.id,
    };
    // TCGplayer's own code for the set, for Mass Entry lines. Magic's codes are
    // TCGplayer's too; Pokémon's comes from the TCGCSV group the listing matched.
    if (game === 'mtg') set.tcgplayer_set_code = String(set.id).toUpperCase();

    const { owned, wanted } = await copiesOf(req.user.id, game, set.id);

    res.json({
      game,
      lang,
      set,
      fetched_at: listing.fetched_at,
      stale: !!listing.stale,
      ...buildCompletion({ game, set, cards, owned, wanted }),
    });
  } catch (error) {
    if (error.message === setListing.CATALOGUE_PENDING) {
      const { label } = games.get(game);
      return res.status(503).json({
        error: `The ${label} card list is still downloading to this device. Try again in a minute.`,
        code: 'catalogue_pending', params: { game: label },
      });
    }
    console.error(`Set completion failed for ${game || '?'} ${setId}:`, error.message);
    // A provider that is down or refusing us is a 502 the user can retry; anything
    // else is ours.
    const upstream = error.isAxiosError || error.response || /^(UPSTREAM_UNAVAILABLE|RATE_LIMIT_EXCEEDED|INVALID_API_KEY|POKEMONTCGAPI_)/.test(error.message);
    res.status(upstream ? 502 : 500).json({
      error: upstream ? "Can't reach the card database. Try again later." : "Couldn't load this set",
    });
  }
});

const COLLECTING = 3;
const PICTURES = 3;

router.get('/started', route("Couldn't load your sets", async (req, res) => {
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });
  // Dearest first, which is the order the pictures and equal sets follow. The
  // language here is the card's, not the copy's.
  const rows = (await ownedCopies(req.user.id, asked))
    .filter(row => row.set_id)
    .map(row => ({ ...row, language: row.card_language }))
    .sort((a, b) => (b.price_trend ?? -Infinity) - (a.price_trend ?? -Infinity));
  const pictures = new Map();
  // Cards with no image_url, whose picture may be art added on this install
  // (cardArt: every custom card, usually). Which of them have some is the
  // client's to know (its art index), so it gets their ids, a few spare.
  const artless = new Map();
  for (const row of rows) {
    const key = `${row.game}|${row.set_id}`;
    if (!row.image_url) {
      const ids = artless.get(key) || artless.set(key, []).get(key);
      if (ids.length < PICTURES * 4 && !ids.includes(row.card_id)) ids.push(row.card_id);
      continue;
    }
    const shown = pictures.get(key) || pictures.set(key, []).get(key);
    if (shown.length < PICTURES && !shown.includes(row.image_url)) shown.push(row.image_url);
  }
  const sets = (await setCompletionProgress(rows))
    .filter(set => setListing.supports(set.game))
    .sort((a, b) => b.percent - a.percent)
    .map(set => ({
      ...set,
      pictures: pictures.get(`${set.game}|${set.setId}`) || [],
      artless: (pictures.get(`${set.game}|${set.setId}`) || []).length < PICTURES ? artless.get(`${set.game}|${set.setId}`) || [] : [],
    }));
  for (const set of sets.filter(s => s.ownedUnique < s.totalCards).slice(0, COLLECTING)) {
    const key = setListing.listingKey(set.game, set.setId, set.lang);
    const stored = await db.get(`SELECT card_ids FROM set_listings WHERE game = ? AND language = ? AND set_id = ?`, [set.game, key.lang, key.setId]);
    if (!stored) continue;
    let ids = [];
    try { ids = JSON.parse(stored.card_ids) || []; } catch { continue; }
    const about = { id: set.setId, name: set.setName };
    const { summary } = buildCompletion({ game: set.game, set: about, cards: await cardRows(ids), ...await copiesOf(req.user.id, set.game, set.setId) });
    set.missing_value = summary.cards.missing_value;
    set.unpriced_missing = summary.cards.unpriced_missing;
  }
  res.json({ sets });
}));

router.get('/sets', route("Couldn't load your sets", async (req, res) => {
  const game = req.query.game ? String(req.query.game).toLowerCase() : null;
  const rows = await db.all(
    `SELECT cc.game, cc.set_id, cc.language, MAX(cc.set_name) AS set_name, COUNT(DISTINCT cc.number) AS owned
       FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.list_type = 'collection' AND COALESCE(cc.set_id, '') <> ''
        ${game ? 'AND cc.game = ?' : ''}
      GROUP BY cc.game, cc.set_id, cc.language`,
    game ? [req.user.id, game] : [req.user.id]
  );
  // One entry per set. A Pokémon set's language is the one most of its copies
  // are in; distinct numbers are summed across languages as an upper bound for
  // ordering only — the set view itself is what counts.
  const bySet = new Map();
  for (const r of rows) {
    if (!setListing.supports(r.game)) continue;
    const key = `${r.game}|${String(r.set_id).toLowerCase()}`;
    const entry = bySet.get(key) || { game: r.game, set_id: r.set_id, set_name: r.set_name, owned: 0, lang: 'en', best: -1 };
    entry.owned += r.owned;
    if (r.game === 'pokemon' && r.owned > entry.best) { entry.best = r.owned; entry.lang = languages.toCode(r.language); }
    bySet.set(key, entry);
  }
  const sets = [...bySet.values()]
    .map(({ best, ...s }) => s)
    .sort((a, b) => b.owned - a.owned || String(a.set_name).localeCompare(String(b.set_name)));
  res.json(sets.slice(0, 300));
}));

// The cards the set view lists beside `card`, to tell whether its number is shared:
// a stored listing naming it, else the cached rows of its set in its language and
// from its provider (other languages and providers repeat every number).
async function listedWith(card, game) {
  const { setId } = setListing.listingKey(game, card.set_id, card.language);
  const stored = await db.all(
    `SELECT card_ids FROM set_listings WHERE game = ? AND LOWER(set_id) = LOWER(?)`, [game, setId]
  );
  for (const row of stored) {
    let ids = [];
    try { ids = JSON.parse(row.card_ids) || []; } catch { ids = []; }
    if (ids.includes(card.id)) return cardRows(ids);
  }
  const provider = (id) => (/^(tcgplayer|tcgdex|pokemontcgapi)-/.exec(id) || [''])[0];
  const rows = await db.all(
    `SELECT id, name, number FROM card_cache WHERE game = ? AND LOWER(set_id) = LOWER(?) AND language IS ?`,
    [game, card.set_id, card.language]
  );
  return rows.filter(r => provider(r.id) === provider(card.id));
}

// Which copy goes is utils/setCompletion.copiesToRemove: the card as the view
// counts it (same set and number, any language, either provider's id), in
// `printing` when one is named (a variant badge) or in any finish (a card tile),
// one in no container first, then one no deck holds, then the newest. The pick and
// the trashing are one transaction, so two quick taps take two different copies.
router.post('/remove', route({ error: "Couldn't delete the card", code: 'delete_failed' }, async (req, res) => {
  const body = req.body || {};
  const cardId = typeof body.card_id === 'string' ? body.card_id.trim() : '';
  if (!cardId || cardId.length > 200) return res.status(400).json({ error: 'card_id is required', code: 'invalid' });
  const printing = body.printing == null || body.printing === '' ? null : body.printing;
  if (printing !== null && !PRINTINGS.includes(printing)) {
    return res.status(400).json({ error: `Invalid printing. One of: ${PRINTINGS.join(', ')}`, code: 'invalid' });
  }
  const card = await db.get(`SELECT id, game, language, set_id, set_name, number FROM card_cache WHERE id = ?`, [cardId]);
  if (!card) return res.status(404).json({ error: "Couldn't find that card", code: 'card_not_found' });
  const game = games.isGame(card.game) ? card.game : (games.gameOfId(card.id) || games.LEGACY_GAME);
  const set = { id: card.set_id, name: card.set_name };
  // As GET / reads them: Pokémon by game (the matcher joins the providers'
  // numberings of a set), every other game by its set code.
  const narrow = game === 'pokemon' ? '' : 'AND LOWER(cc.set_id) = LOWER(?)';
  const params = game === 'pokemon' ? [req.user.id, game] : [req.user.id, game, card.set_id];
  const cards = await listedWith(card, game);
  const result = await db.withTransaction(async () => {
    const rows = await db.all(
      `SELECT c.id, c.card_id, c.printing, c.location_id, c.compartment_id, c.list_type,
              cc.name, cc.set_id, cc.set_name, cc.number,
              EXISTS (SELECT 1 FROM deck_allocations da WHERE da.entry_id = c.id) AS in_deck
         FROM collection c JOIN card_cache cc ON cc.id = c.card_id
        WHERE c.user_id = ? AND c.list_type = 'collection' AND cc.game = ? ${narrow}`,
      params
    );
    const [copy] = copiesToRemove(rows, { set, game, number: card.number, printing, cardId: card.id, cards });
    if (!copy) return null;
    const { batchId } = await trashEntries([copy.id], req.user.id);
    return { copy, batchId };
  });
  if (!result) {
    return res.status(404).json({ error: "You don't have a copy of this card to delete", code: 'no_copy', params: { printing } });
  }
  res.json({
    removed: 1,
    entry_id: result.copy.id,
    card_id: result.copy.card_id,
    printing: result.copy.printing || 'Normal',
    trash_batch: result.batchId,
  });
}));

module.exports = router;
