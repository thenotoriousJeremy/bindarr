// Packs: the products of a game without boosters, which always hold the same cards
// (shared/games.json `packs`: Marvel Champions), into the collection whole.
//
// GET  /api/packs?game=       every pack: how many cards and copies it holds, and how much
//                             of it the user has
// GET  /api/packs/cards?id=   one pack's cards and how many of each, in number order
// POST /api/packs/import      { packs: [id], location_id?, boxes? }
//      Adds one of each pack, every copy in it: to Unsorted, to the container
//      `location_id`, or with `boxes` each to a new box named after it. However many packs,
//      it is one request and one history batch (batch_id), so one Undo takes it back.
//
// How many copies of a card a pack holds is part of the card (attributes.quantity,
// marvelcdbApi.js). A pack's id is its set's.
const express = require('express');
const db = require('../db');
const cardApi = require('../utils/cardApi');
const games = require('../utils/games');
const { importLimiter } = require('../middleware/auth');
const { addCopies } = require('../utils/addCopies');
const { newBatchId } = require('../utils/collectionHistory');
const { defaultPricePaid } = require('../utils/importPipeline');
const { valuationOf } = require('../utils/priceHelpers');
const { route, Refusal } = require('../utils/route');

const router = express.Router();

const PACK_GAMES = games.withFeature('packs');
// More packs than any of these games has.
const MAX_PACKS = 200;

const QUANTITY = `json_extract(cc.attributes, '$.quantity')`;
const packGame = (id) => PACK_GAMES.find(game => typeof id === 'string' && id.startsWith(games.get(game).setIdPrefix));

// The game's cards, fetched if this install has none yet.
async function ready(game) {
  try {
    await (await cardApi.apiForGame(game)).ensureCatalogue();
  } catch (error) {
    throw new Refusal(502, "Can't get the list of packs. Try again later.", 'packs_unavailable');
  }
}

const cardsOf = (id, columns = 'cc.*') => db.all(
  `SELECT ${columns}, ${QUANTITY} AS copies FROM card_cache cc
    WHERE cc.set_id = ? AND ${QUANTITY} > 0 ORDER BY CAST(cc.number AS INTEGER), cc.number`, [id]
);

router.get('/', route("Couldn't load the packs", async (req, res) => {
  const game = String(req.query.game || PACK_GAMES[0]);
  if (!PACK_GAMES.includes(game)) return res.status(400).json({ error: "This game doesn't have packs" });
  await ready(game);
  // `owned` is how many whole packs the user's copies make, `have` how many of one
  // pack's copies they come to.
  const packs = await db.all(
    `SELECT s.id, s.name, s.series AS kind, s.release_date, p.cards, p.copies, p.have, p.owned
       FROM (
         SELECT set_id, COUNT(*) AS cards, SUM(n) AS copies, SUM(MIN(n, have)) AS have, MIN(have / n) AS owned
           FROM (
             SELECT cc.set_id, ${QUANTITY} AS n,
                    COALESCE((SELECT SUM(c.quantity) FROM collection c
                               WHERE c.user_id = ? AND c.card_id = cc.id AND c.list_type = 'collection'), 0) AS have
               FROM card_cache cc WHERE cc.game = ?
           ) WHERE n > 0 GROUP BY set_id
       ) p JOIN sets s ON s.id = p.set_id
      ORDER BY s.release_date, s.name`,
    [req.user.id, game]
  );
  res.json({ game, packs });
}));

router.get('/cards', route("Couldn't load this pack", async (req, res) => {
  const { id } = req.query;
  const game = packGame(id);
  if (!game) return res.status(400).json({ error: 'A pack id is required' });
  await ready(game);
  const rows = await cardsOf(id, 'cc.id, cc.name, cc.number, cc.supertype, cc.types, cc.attributes');
  if (!rows.length) return res.status(404).json({ error: "Couldn't find that pack", code: 'pack_not_found' });
  res.json({
    id,
    // `group` is what the card is kept with: a hero, a villain or another encounter set,
    // else its aspect.
    cards: rows.map(({ types, attributes, ...card }) => ({ ...card, group: JSON.parse(attributes).set || JSON.parse(types || '[]')[0] || null })),
  });
}));

router.post('/import', importLimiter, route("Couldn't add the packs", async (req, res) => {
  const { packs, location_id: locationId = null, boxes = false } = req.body || {};
  const ids = Array.isArray(packs) ? [...new Set(packs)] : [];
  if (!ids.length || ids.length > MAX_PACKS || !ids.every(packGame)) {
    return res.status(400).json({ error: 'packs is a list of pack ids' });
  }
  if (locationId && !boxes && !(await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [locationId, req.user.id]))) {
    return res.status(400).json({ error: "Couldn't find that binder or box" });
  }
  for (const game of new Set(ids.map(packGame))) await ready(game);

  const valuation = valuationOf(req.user);
  const wanted = [];
  for (const id of ids) {
    const rows = await cardsOf(id);
    if (!rows.length) return res.status(404).json({ error: "Couldn't find that pack", code: 'pack_not_found' });
    const copies = rows.flatMap((card) => {
      const copy = { card_id: card.id, printing: 'Normal', language: card.language || 'English' };
      copy.paid = defaultPricePaid(req.user, card, { printing: copy.printing, condition: 'Near Mint' }, valuation);
      return Array.from({ length: card.copies }, () => copy);
    });
    wanted.push({ id, name: rows[0].set_name, game: packGame(id), copies });
  }

  const batchId = newBatchId();
  const done = [];
  await db.withTransaction(async () => {
    if (boxes) {
      for (const { name, game, copies } of wanted) {
        done.push(await addCopies(req.user.id, copies, { game, batchId, box: { name, type: 'Box' } }));
      }
      return;
    }
    for (const game of new Set(wanted.map(pack => pack.game))) {
      const copies = wanted.filter(pack => pack.game === game).flatMap(pack => pack.copies);
      done.push(await addCopies(req.user.id, copies, { game, batchId, locationId }));
    }
  });
  res.json({
    success: true,
    packs: wanted.map(({ id, name }) => ({ id, name })),
    added: done.reduce((n, d) => n + d.added, 0),
    unplaced: done.reduce((n, d) => n + d.unplaced, 0),
    places: done.map(d => d.place).filter(Boolean),
    batch_id: batchId,
  });
}));

module.exports = router;
