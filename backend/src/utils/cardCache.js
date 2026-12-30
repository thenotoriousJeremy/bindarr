// The one place that knows card_cache's column list.
//
// Every provider (pokemontcg.io, Scryfall, TCGdex) had its own copy of this
// INSERT, so adding a column meant finding all of them — and the third provider
// would have made a fourth copy. They all produce the same normalized card shape
// before writing, so they all write through here instead.
const db = require('../db');
const { RULES_TEXT_COLUMNS, rulesTextParams } = require('./mtgRulesText');

const COLUMNS = [
  'id', 'name', 'supertype', 'subtypes', 'types', 'rarity', 'set_id', 'set_name',
  'number', 'image_url', 'image_url_back', 'price_trend', 'price_normal', 'price_holofoil',
  'price_reverse_holofoil', 'price_avg1', 'price_avg7', 'price_avg30', 'cmc',
  'color_identity', 'game', 'language', 'printed_name',
  'tcgplayer_url', 'cardmarket_url', 'tcgplayer_product_id',
  'price_currency', 'price_source', 'oracle_id', 'oracle_text',
  // Card fields Riftbound brought (riftcodexApi): which way the card is printed,
  // its artist, its rules text, and its numeric stats as JSON. Generic on purpose;
  // null for every provider that does not fill them.
  'orientation', 'artist', 'card_text', 'attributes',
  // Magic's etched-foil price (scryfallApi); null for every other provider.
  'price_etched',
];
// Magic's rules text (type line, oracle text, cost, stats, keywords), which
// Scryfall-syntax filtering reads. Always last, matching rulesTextParams below.
COLUMNS.push(...RULES_TEXT_COLUMNS);

// A page of results can be 250 cards and one round trip per card cost more than
// the provider fetch did, so rows go in batched — chunked small enough that the
// bound-parameter count stays well inside SQLite's limit.
const CHUNK = 50;

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

// The columns a price sweep owns, for a provider that has no prices of its own.
// RiftCodex carries none, so its catalogue re-caches with every one of these
// null — and the upsert below would write those nulls over every price the
// Riftbound sweep found, emptying it on each weekly refresh with nothing in the
// logs. `keepPrices` keeps the stored value wherever the incoming one is null.
const PRICE_COLUMNS = new Set([
  'price_trend', 'price_normal', 'price_holofoil', 'price_reverse_holofoil',
  'price_avg1', 'price_avg7', 'price_avg30', 'price_source', 'price_etched',
]);

// What a later write must not take away, whatever provider sends it.
//
// A TCGdex set brief, a TCGdex search hit and a pokemontcg.io page all carry less
// than the row they land on: no TCGplayer product id (the TCGCSV map wrote it),
// often no marketplace link, and their own Cardmarket price in place of the
// TCGplayer one TCGCSV wrote. Upserting them as they came reset a priced card's
// product id to null and its USD price to a EUR one, on every catalog build and
// every search. The rules live here rather than with each caller so that no
// caller can forget them:
//
//   · product id and links: an incoming null keeps what is stored.
//   · prices TCGCSV wrote (price_source 'tcgcsv' or 'tcgcsv-en', see
//     tcgcsvApi.priceSet) belong to the TCGCSV sweep. A provider's own price
//     never replaces them: every price column it writes, source and currency
//     included, stays as TCGCSV left it, so a row never mixes the two. The same goes
//     for WhatTrack's (whattrackApi.js).
//   · `opts.incomplete` rows (below) never overwrite a stored row at all.
const KEEP_KNOWN = new Set(['tcgplayer_product_id', 'tcgplayer_url', 'cardmarket_url']);
const TCGCSV_SOURCES = `('tcgcsv', 'tcgcsv-en')`;
const TCGCSV_OWNED = new Set([
  'price_trend', 'price_normal', 'price_holofoil', 'price_reverse_holofoil', 'price_currency', 'price_source',
]);

function assignment(c, keepPrices) {
  let value = keepPrices && PRICE_COLUMNS.has(c) ? `COALESCE(excluded.${c}, card_cache.${c})` : `excluded.${c}`;
  if (KEEP_KNOWN.has(c)) value = `COALESCE(excluded.${c}, card_cache.${c})`;
  // A TCGdex card with no art may have borrowed TCGplayer's (pokemonTcgplayer.js);
  // TCGdex still sends none, which must not blank it again.
  if (c === 'image_url') {
    value = `CASE WHEN card_cache.id LIKE 'tcgdex-%'
      THEN COALESCE(NULLIF(excluded.image_url, ''), card_cache.image_url) ELSE excluded.image_url END`;
  }
  // Nor does a Pokémon card without a rarity take away one found elsewhere (pokemonDetails.js).
  // A stored card with no kind is a set list's, whose Common means nothing.
  if (c === 'rarity') {
    value = `CASE WHEN excluded.game = 'pokemon' AND COALESCE(excluded.rarity, 'None') = 'None'
      AND card_cache.supertype <> '' AND card_cache.rarity IS NOT NULL
      THEN card_cache.rarity ELSE excluded.rarity END`;
  }
  if (TCGCSV_OWNED.has(c)) {
    value = `CASE WHEN (card_cache.price_source IN ${TCGCSV_SOURCES} OR card_cache.price_source LIKE 'whattrack%')
      AND COALESCE(excluded.price_source, '') NOT IN ${TCGCSV_SOURCES}
      THEN card_cache.${c} ELSE ${value} END`;
  }
  return `${c} = ${value}`;
}

// Upsert, not INSERT OR REPLACE. REPLACE deletes the row and inserts a new one, so
// every column this list does NOT name is silently reset to its default — which
// already cost price_1st_edition (written by tcgcsvApi, never by a provider) on every
// re-cache, and would cost the English name learned below the same way.
const setClauseFor = (keepPrices) => COLUMNS
  .filter(c => c !== 'id' && c !== 'name')
  .map(c => assignment(c, keepPrices))
  .join(', ');
const SET_CLAUSE = setClauseFor(false);
const KEEP_PRICES_SET_CLAUSE = setClauseFor(true);

// `name` is the one column an incoming row can be WORSE at. A non-English TCGdex
// card carries its localized name in both `name` and `printed_name` because TCGdex
// has no English name to give (see tcgdexApi.normalizeCard) — but one may since have
// been learned from the card's English printing (cardApi.learnEnglishName), and that
// is what makes a Japanese card findable by typing its English name. Keep it: an
// incoming name that IS just the printed name is not new information.
const NAME_CLAUSE = `name = CASE
    WHEN excluded.name = excluded.printed_name AND card_cache.name <> card_cache.printed_name
    THEN card_cache.name ELSE excluded.name END`;

// Upsert already-normalized cards. `game` is passed rather than read off the card
// so a provider can never write rows under the wrong game by forgetting a field.
//
// `opts.incomplete` marks rows written from a partial source — a TCGdex set brief
// carries only id/name/number/image, no rarity, types or prices. Such a row is
// stamped as already-stale so every freshness check in the app treats it as
// needing a refetch, instead of it looking current forever and showing a real
// card with $0.00 and the wrong rarity. It also never overwrites a row that is
// already stored: whatever is there, a hydrated card or an earlier brief, knows
// at least as much as a brief does.
//
// `opts.keepPrices`: the provider carries no prices; see PRICE_COLUMNS above.
//
// `opts.noRarity`: the game has no rarities, so a card without one is not a Common.
async function cacheNormalizedCards(cards, game, opts = {}) {
  const stamp = opts.incomplete ? `'1970-01-01 00:00:00'` : 'CURRENT_TIMESTAMP';
  const setClause = opts.keepPrices ? KEEP_PRICES_SET_CLAUSE : SET_CLAUSE;
  const onConflict = opts.incomplete
    ? 'DO NOTHING'
    : `DO UPDATE SET ${NAME_CLAUSE}, ${setClause}, last_updated = ${stamp}`;
  const rowSql = `(${COLUMNS.map(() => '?').join(', ')}, ${stamp})`;
  const rows = (cards || []).filter(c => c && c.id);
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params = [];
    for (const c of chunk) {
      params.push(
        c.id, c.name || '', c.supertype || '',
        JSON.stringify(c.subtypes || []), JSON.stringify(c.types || []),
        c.rarity || (opts.noRarity || (game === 'pokemon' && c.supertype) ? null : 'Common'), c.set_id || '', c.set_name || '', c.number || '',
        // Only double-faced Magic cards have a back; null for every other row.
        c.image_url || '', c.image_url_back || null, num(c.price_trend), num(c.price_normal),
        num(c.price_holofoil), num(c.price_reverse_holofoil), num(c.price_avg1),
        num(c.price_avg7), num(c.price_avg30), num(c.cmc),
        JSON.stringify(c.color_identity || []), game,
        c.language || 'English', c.printed_name || null,
        c.tcgplayer_url || null, c.cardmarket_url || null,
        num(c.tcgplayer_product_id),
        c.price_currency || 'USD', c.price_source || null,
        // Magic only (scryfallApi.normalizeCard); the deck rules read both. Text is
        // '' for a card read and found blank, null for one never read.
        c.oracle_id || null, c.oracle_text ?? null,
        c.orientation || null, c.artist || null, c.card_text || null,
        c.attributes ? JSON.stringify(c.attributes) : null,
        num(c.price_etched),
      );
      params.push(...rulesTextParams(c));
    }
    await db.run(
      `INSERT INTO card_cache (${COLUMNS.join(', ')}, last_updated)
       VALUES ${chunk.map(() => rowSql).join(', ')}
       ON CONFLICT(id) ${onConflict}`,
      params
    );
  }
}

module.exports = { cacheNormalizedCards, CARD_CACHE_COLUMNS: COLUMNS };
