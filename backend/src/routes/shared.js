const express = require('express');
const db = require('../db');
const { resolveCardPrice, parseCardRow, copyValue, valuationOf } = require('../utils/priceHelpers');
const { compartmentLabel } = require('../utils/compartmentSort');
const binderArt = require('../utils/binderArtStore');
const { sendFileAt } = require('../utils/sendFileAt');
const { shareLimiter } = require('../middleware/auth');
const { defaultList } = require('../utils/defaultWishlist');
const { route } = require('../utils/route');
const fxRates = require('../fxRates');
const { convert, pickUnit, roundMoney } = require('../utils/fx');

const router = express.Router();

// Public, so per address (middleware/auth.js). Each view below reads a whole
// collection on the one database connection everybody shares.
router.use(shareLimiter);

// The collection view, built, for a few seconds: a link posted somewhere busy is
// opened by many people at once, and each of them used to rebuild the same
// collection and its stats. Keyed by the owner and what the view depends on; the
// owner's row is still read on every request, so turning sharing off takes effect
// at once. A copy is at most SHARE_CACHE_MS behind the owner's edits.
const SHARE_CACHE_MS = 15 * 1000;
const SHARE_CACHE_MAX = 100;
const shareCache = new Map();   // key -> { at, body }

function cachedShare(key) {
  const hit = shareCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > SHARE_CACHE_MS) {
    shareCache.delete(key);
    return null;
  }
  return hit.body;
}

function rememberShare(key, body) {
  if (shareCache.size >= SHARE_CACHE_MAX) shareCache.delete(shareCache.keys().next().value);
  shareCache.set(key, { at: Date.now(), body });
}

// One container, laid out the way its owner sees it: its pages or rows, and the
// slot each card sits in — so a shared binder reads as a binder and a shared box
// as a box, instead of collapsing to a flat card list.
//
// Gated on share_locations, not just share_enabled: where a card is stored is
// exactly what this exposes, and that is the setting the owner opts into.
router.get('/:share_token/containers/:id', route("Couldn't load this binder or box", async (req, res) => {
  const { share_token, id } = req.params;
  const owner = await db.get(`SELECT id, username, share_enabled, share_locations FROM users WHERE share_token = ?`, [share_token]);
  if (!owner || owner.share_enabled === 0) {
    return res.status(404).json({ error: "This collection is private or doesn't exist", code: 'share_not_found' });
  }
  if (owner.share_locations !== 1) {
    return res.status(404).json({ error: "This collection doesn't show where its cards are stored", code: 'share_no_locations' });
  }

  const location = await db.get(
    `SELECT id, name, type, sort_order, allow_stacking, page_columns FROM locations WHERE id = ? AND user_id = ?`,
    [id, owner.id]
  );
  if (!location) return res.status(404).json({ error: "Couldn't find that binder or box", code: 'container_not_found' });

  const compartments = await db.all(
    `SELECT id, idx, label, capacity FROM compartments WHERE location_id = ? ORDER BY idx ASC`,
    [location.id]
  );

  // Same public column set as the collection share above — no purchase price,
  // no ROI — plus the placement columns the layout is drawn from.
  const rows = await db.all(`
    SELECT c.id AS entry_id, c.card_id, c.compartment_id, c.position, c.quantity, c.condition,
           c.printing, c.language, c.favorite, c.is_trade, c.market_value,
           cc.name, cc.printed_name, cc.supertype, cc.subtypes, cc.types, cc.rarity,
           cc.set_id, cc.set_name, cc.number, cc.image_url, cc.orientation, cc.game, cc.cmc, cc.color_identity,
           cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched,
           cc.price_currency
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.location_id = ? AND c.user_id = ? AND c.list_type = 'collection'
    ORDER BY c.position ASC, c.id ASC
  `, [location.id, owner.id]);

  const cards = rows.map(row => ({ ...parseCardRow(row), price_trend: resolveCardPrice(row) }));

  // Binder artwork travels with the page it decorates. Its image is served by
  // the route below, which re-checks this same share and container.
  const artwork = (await binderArt.layersForLocation(location.id, owner.id)).map(layer => ({
    ...layer,
    image_url: `/api/shared/${encodeURIComponent(share_token)}/containers/${location.id}/art/${layer.artwork_id}`,
  }));

  res.json({
    owner: owner.username,
    location,
    compartments: compartments.map(c => ({ ...c, display_label: compartmentLabel(c, location.type) })),
    cards,
    artwork
  });
}));

// A binder artwork image, public only through a shared container that shows it.
// Same gate as the container itself (share_enabled and share_locations), and the
// artwork must be on a page of THAT container: knowing an artwork id is not
// enough, and an image the owner uploaded but never placed stays private.
router.get('/:share_token/containers/:id/art/:artworkId', route("Couldn't load the artwork", async (req, res) => {
  const { share_token, id, artworkId } = req.params;
  const owner = await db.get(`SELECT id, share_enabled, share_locations FROM users WHERE share_token = ?`, [share_token]);
  if (!owner || owner.share_enabled === 0 || owner.share_locations !== 1) {
    return res.status(404).json({ error: "Couldn't find that artwork" });
  }
  const row = await db.get(
    `SELECT a.id, a.mime FROM binder_artwork a
       JOIN binder_art_layers l ON l.artwork_id = a.id AND l.user_id = a.user_id
       JOIN compartments c ON c.id = l.compartment_id
       JOIN locations loc ON loc.id = c.location_id AND loc.user_id = a.user_id
      WHERE a.id = ? AND a.user_id = ? AND loc.id = ?
      LIMIT 1`,
    [artworkId, owner.id, id]
  );
  const file = row && binderArt.resolve(owner.id, row.id);
  if (!file) return res.status(404).json({ error: "Couldn't find that artwork" });
  res.set('Content-Type', row.mime);
  // Revalidated, so turning sharing off takes effect on the next view.
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  sendFileAt(res, file);
}));

// The owner's copies, every one, those listed for trade (`tradeOnly`), or those
// carrying one tag the owner shared (`tagId`), without private fields (purchase
// price, ROI; locations only when the owner shares them). Each valued the way the
// owner values it, so the shared total agrees with theirs.
async function collectionRows(ownerId, tradeOnly, shareLocations, { tagId = null, valuation = null } = {}) {
  const rows = await db.all(`
    SELECT
      c.id as entry_id,
      c.card_id,
      c.quantity,
      c.condition,
      c.printing,
      c.language,
      c.added_at,
      c.is_trade,
      c.favorite,
      c.list_type,
      -- The owner's own valuation for this copy (a graded slab, usually), which
      -- resolveCardPrice prefers. Without it a shared collection prices every
      -- slab as if it were raw, and its total disagrees with the owner's.
      c.market_value,
      c.grader, c.grade, c.signed, c.altered, c.misprint, c.proxy,
      cc.name,
      -- The name as printed on a non-English card, so a shared Japanese
      -- collection reads the way the cards actually look.
      cc.printed_name,
      cc.supertype,
      cc.subtypes,
      cc.types,
      -- For the colour sort, which buckets by colour identity.
      cc.color_identity,
      cc.rarity,
      cc.set_id,
      cc.set_name,
      cc.number,
      cc.image_url, cc.orientation,
      cc.price_trend,
      cc.price_normal,
      cc.price_holofoil,
      cc.price_reverse_holofoil,
      cc.price_1st_edition,
      cc.price_etched,
      cc.price_currency,
      cc.game,
      cc.cmc,
      l.name AS location_name
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    LEFT JOIN locations l ON c.location_id = l.id
    WHERE c.user_id = ? AND c.list_type = 'collection'${tradeOnly ? ' AND c.is_trade = 1' : ''}
      ${tagId ? 'AND EXISTS (SELECT 1 FROM collection_tags ct WHERE ct.collection_id = c.id AND ct.tag_id = ?)' : ''}
    ORDER BY c.added_at DESC
  `, tagId ? [ownerId, tagId] : [ownerId]);
  return rows.map(row => {
    const card = {
      ...parseCardRow(row),
      price_trend: copyValue(row, valuation || valuationOf(null)),
    };
    // Card locations are private by default; only expose when the owner has
    // opted in, and strip the raw column otherwise.
    delete card.location_name;
    if (shareLocations) card.location = row.location_name || null; // null: in no binder or box
    return card;
  });
}

// The owner's Wishlist (?list=wishlist): their default list on the Lists feature
// (utils/defaultWishlist.js), which the hearts on cards fill and the collection's
// old wishlist was moved onto. One row per wanted card, shaped like a collection
// row so the page draws it the same way: `quantity` is the number of copies
// wanted, the condition is the lowest the owner would take (Near Mint when they
// named none), and nothing about storage applies to a card nobody holds yet.
async function wishlistRows(ownerId) {
  const list = await defaultList(ownerId);
  if (!list) return [];
  const rows = await db.all(`
    SELECT i.id AS entry_id, i.card_id, i.quantity_wanted AS quantity, i.condition_min, i.language AS wanted_language,
           i.added_at,
           cc.name, cc.printed_name, cc.supertype, cc.subtypes, cc.types, cc.color_identity, cc.rarity,
           cc.set_id, cc.set_name, cc.number, cc.image_url, cc.orientation, cc.game, cc.language,
           cc.price_trend, cc.price_currency
      FROM card_list_items i
      JOIN card_cache cc ON cc.id = i.card_id
     WHERE i.list_id = ?
     ORDER BY i.added_at DESC, i.id DESC`, [list.id]);
  return rows.map(({ condition_min, wanted_language, ...row }) => ({
    ...parseCardRow(row),
    condition: condition_min || 'Near Mint',
    printing: 'Normal',
    language: wanted_language || row.language || 'English',
    is_trade: 0,
    favorite: 0,
    list_type: 'wishlist',
    // A wanted card's price is its market price, as the Lists view counts it.
    price_trend: row.price_trend > 0 ? row.price_trend : 0,
  }));
}

// Retrieve a shared collection by share token
router.get('/:share_token', route("Couldn't load the shared collection", async (req, res) => {
  const { share_token } = req.params;
  const listType = req.query.list || 'collection';

  const owner = await db.get(`SELECT id, username, share_enabled, share_locations, value_by_condition, condition_factors FROM users WHERE share_token = ?`, [share_token]);
  if (!owner || owner.share_enabled === 0) {
    return res.status(404).json({ error: "This collection is private or doesn't exist", code: 'share_not_found' });
  }

  // ?list=tag&tag=<id>: the copies carrying one of the owner's tags, only if the
  // owner shared that tag (Collection > Tags). Anything else is a 404, the same
  // answer as a tag that does not exist, so ids cannot be probed.
  let tag = null;
  if (listType === 'tag') {
    const tagId = Number(req.query.tag);
    tag = Number.isSafeInteger(tagId) && tagId > 0
      ? await db.get(`SELECT id, name, color FROM tags WHERE id = ? AND user_id = ? AND shared = 1`, [tagId, owner.id])
      : null;
    if (!tag) return res.status(404).json({ error: "This tag isn't shared", code: 'tag_not_shared' });
  }

  const cacheKey = JSON.stringify([owner.id, share_token, owner.share_locations, String(listType), tag ? tag.id : null,
    owner.value_by_condition, owner.condition_factors]);
  const cached = cachedShare(cacheKey);
  if (cached) return res.json(cached);

  const shareLocations = owner.share_locations === 1;
  const formatted = listType === 'wishlist'
    ? await wishlistRows(owner.id)
    : await collectionRows(owner.id, listType === 'trade', shareLocations, { tagId: tag ? tag.id : null, valuation: valuationOf(owner) });

  // Calculate public stats
  let totalCards = 0;
  // Different cards: a row is one copy, and three alike are one card.
  const uniqueCards = new Set(formatted.map(row => row.card_id)).size;
  let totalValue = 0;
  // One currency for the total, the one the dashboard would report in: USD, or with no
  // exchange rates the only one there is. Prices quoted in two cannot be added without.
  const currencyOf = (row) => row.price_currency || 'USD';
  const currencies = new Set(formatted.filter(row => row.price_trend > 0).map(currencyOf));
  const fx = await fxRates.latestRates();
  const unit = pickUnit(currencies, 'USD', fx);

  const typeCounts = {};
  const rarityCounts = {};
  const setCounts = {};

  formatted.forEach(row => {
    const qty = row.quantity || 1;
    const price = (unit && convert(row.price_trend || 0, currencyOf(row), unit, fx)) || 0;

    totalCards += qty;
    totalValue += qty * price;

    row.types.forEach(t => {
      typeCounts[t] = (typeCounts[t] || 0) + qty;
    });
    if (row.types.length === 0) {
      typeCounts['Colorless'] = (typeCounts['Colorless'] || 0) + qty;
    }

    const rarity = row.rarity || 'Unknown';
    rarityCounts[rarity] = (rarityCounts[rarity] || 0) + qty;

    if (!setCounts[row.set_id]) {
      setCounts[row.set_id] = { name: row.set_name, game: row.game, count: 0, value: 0 };
    }
    setCounts[row.set_id].count += qty;
    setCounts[row.set_id].value += qty * price;
  });

  const body = {
    owner: owner.username,
    shareLocations,
    ...(tag ? { tag: { id: tag.id, name: tag.name, color: tag.color } } : {}),
    collection: formatted,
    stats: {
      summary: {
        totalCards,
        uniqueCards,
        totalValue: unit ? roundMoney(totalValue, unit) : null,
        currency: unit
      },
      types: Object.keys(typeCounts).map(name => ({ name, value: typeCounts[name] })),
      rarities: Object.keys(rarityCounts).map(name => ({ name, value: rarityCounts[name] })),
      sets: Object.keys(setCounts).map(id => ({
        id,
        name: setCounts[id].name,
        game: setCounts[id].game,
        count: setCounts[id].count,
        value: unit ? roundMoney(setCounts[id].value, unit) : 0
      })).sort((a, b) => b.value - a.value).slice(0, 8)
    }
  };
  rememberShare(cacheKey, body);
  res.json(body);

}));

module.exports = router;
