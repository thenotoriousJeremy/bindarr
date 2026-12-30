// Planned pockets (#257): wishlist cards laid out in a binder arranged by hand before
// they are owned. utils/plannedPockets has what a plan is and how filing treats it.
const express = require('express');
const db = require('../db');
const { route, Refusal } = require('../utils/route');
const { isBinderType, locationAcceptsCard } = require('../utils/compartmentSort');
const { parseCardRow } = require('../utils/priceHelpers');
const { handPocket, exchangePlans } = require('../utils/plannedPockets');
const { placesOf, recordMoved } = require('../utils/collectionHistory');

const router = express.Router();

const CARD_COLUMNS = `cc.name, cc.printed_name, cc.game, cc.set_id, cc.set_name, cc.number, cc.rarity, cc.supertype, cc.subtypes, cc.types,
  cc.image_url, cc.orientation, cc.language, cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_currency`;

const ownLocation = async (id, userId) => {
  const location = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!location) throw new Refusal(404, "Couldn't find that binder or box");
  return location;
};

// A pocket a card can be planned into: on the user's own, unlocked, hand-arranged binder.
async function pageFor(compartmentId, pocket, userId) {
  const page = await db.get(
    `SELECT cp.id, cp.capacity, cp.locked AS page_locked, l.id AS location_id, l.type, l.sort_order, l.game, l.locked
       FROM compartments cp JOIN locations l ON l.id = cp.location_id
      WHERE cp.id = ? AND l.user_id = ?`, [compartmentId, userId]);
  if (!page) throw new Refusal(404, "Couldn't find that page or row");
  if (!isBinderType(page.type) || page.sort_order !== 'custom') {
    throw new Refusal(400, 'Only a binder arranged by hand can have planned cards', 'plan_not_by_hand');
  }
  if (page.locked || page.page_locked) throw new Refusal(400, 'This page is locked. Unlock it first.', 'page_locked');
  if (!Number.isInteger(pocket) || pocket < 1 || pocket > page.capacity) throw new Refusal(400, 'Invalid slot');
  return page;
}

// The plans of one binder, each with its card.
router.get('/planned-pockets', route("Couldn't load the planned cards", async (req, res) => {
  const location = await ownLocation(req.query.location_id, req.user.id);
  const rows = await db.all(
    `SELECT p.id, p.compartment_id, p.pocket, p.card_id, ${CARD_COLUMNS}
       FROM planned_pockets p
       JOIN compartments cp ON cp.id = p.compartment_id
       JOIN card_cache cc ON cc.id = p.card_id
      WHERE cp.location_id = ? AND p.user_id = ?
      ORDER BY cp.idx, p.pocket`, [location.id, req.user.id]);
  res.json({ plans: rows.map(parseCardRow) });
}));

// The cards there are to plan: every card on any of the user's wishlists that the binder
// takes, with the binders and boxes that hold a copy (`in`) or plan it (`planned`).
router.get('/planned-pockets/choices', route("Couldn't load your wishlists", async (req, res) => {
  const location = await ownLocation(req.query.location_id, req.user.id);
  const wanted = `SELECT i.card_id FROM card_list_items i JOIN card_lists l ON l.id = i.list_id
                   WHERE l.user_id = ? AND l.kind = 'wishlist'`;
  const rows = await db.all(
    `SELECT cc.id AS card_id, ${CARD_COLUMNS} FROM card_cache cc WHERE cc.id IN (${wanted})
      ORDER BY cc.set_name COLLATE NOCASE, CAST(cc.number AS INTEGER), cc.name COLLATE NOCASE`, [req.user.id]);
  const names = async (sql) => {
    const map = new Map();
    for (const { card_id, name } of await db.all(sql, [req.user.id, req.user.id])) {
      map.set(card_id, [...(map.get(card_id) || []), name]);
    }
    return map;
  };
  const held = await names(
    `SELECT DISTINCT c.card_id, l.name FROM collection c JOIN locations l ON l.id = c.location_id
      WHERE c.user_id = ? AND c.card_id IN (${wanted}) ORDER BY l.name`);
  const planned = await names(
    `SELECT DISTINCT p.card_id, l.name FROM planned_pockets p
       JOIN compartments cp ON cp.id = p.compartment_id JOIN locations l ON l.id = cp.location_id
      WHERE p.user_id = ? AND p.card_id IN (${wanted}) ORDER BY l.name`);
  const cards = rows.map(parseCardRow)
    .filter(card => !location.game || location.game === 'any' || card.game === location.game)
    .map(card => ({ ...card, in: held.get(card.card_id) || [], planned: planned.get(card.card_id) || [] }));
  res.json({ cards });
}));

// Plan a card into an empty pocket; one already planned there is replaced.
router.put('/planned-pockets', route("Couldn't plan the card", async (req, res) => {
  const { compartment_id: compartmentId, pocket, card_id: cardId } = req.body || {};
  const plan = await db.withTransaction(async () => {
    const page = await pageFor(compartmentId, pocket, req.user.id);
    const card = typeof cardId === 'string'
      ? await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]) : null;
    if (!card) throw new Refusal(404, "Couldn't find that card");
    // Only the game is held against it here: the other rules look at a copy, which
    // there isn't yet.
    if (!locationAcceptsCard({ game: page.game }, card)) throw new Refusal(400, "That binder doesn't allow this card", 'plan_not_allowed');
    const there = await handPocket(req.user.id, { compartment_id: page.id, pocket });
    if (there.cards.length) throw new Refusal(409, 'That pocket already has a card', 'pocket_taken');
    await db.run(
      `INSERT INTO planned_pockets (user_id, compartment_id, pocket, card_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(compartment_id, pocket) DO UPDATE SET card_id = excluded.card_id`,
      [req.user.id, page.id, pocket, cardId]);
    return db.get(`SELECT id, compartment_id, pocket, card_id FROM planned_pockets WHERE compartment_id = ? AND pocket = ?`, [page.id, pocket]);
  });
  res.json(plan);
}));

// Move a planned card to another pocket. What is there takes its old place.
router.post('/planned-pockets/:id/move', route("Couldn't place the card", async (req, res) => {
  const { compartment_id: compartmentId, pocket } = req.body || {};
  await db.withTransaction(async () => {
    const plan = await db.get(`SELECT * FROM planned_pockets WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
    if (!plan) throw new Refusal(404, "That planned card isn't there anymore");
    const from = await pageFor(plan.compartment_id, plan.pocket, req.user.id);
    const to = await pageFor(compartmentId, pocket, req.user.id);
    const there = await handPocket(req.user.id, { compartment_id: to.id, pocket });
    const coming = there.cards.map(c => c.id);
    // Between binders, each side takes only its own game, as when planning a card.
    const fits = async (page, cardIds) => {
      for (const cardId of cardIds) {
        const card = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
        if (card && !locationAcceptsCard({ game: page.game }, card)) return false;
      }
      return true;
    };
    const back = [...there.cards.map(c => c.card_id), ...(there.plan ? [there.plan.card_id] : [])];
    if (from.location_id !== to.location_id && !(await fits(to, [plan.card_id]) && await fits(from, back))) {
      throw new Refusal(400, "That binder doesn't allow this card", 'plan_not_allowed');
    }
    const moved = await exchangePlans(req.user.id,
      { compartment_id: from.id, pocket: plan.pocket }, { compartment_id: to.id, pocket }, { coming });
    if (!moved) throw new Refusal(409, 'That pocket already has a planned card', 'pocket_planned');
    const before = await placesOf(req.user.id, coming);
    for (const id of coming) {
      await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [from.id, from.location_id, plan.pocket * 1000, id, req.user.id]);
    }
    await recordMoved(req.user.id, before);
  });
  res.json({ message: 'Card moved' });
}));

// Take a card off the plan. It stays on its wishlist, and planning it again is the undo.
router.delete('/planned-pockets/:id', route("Couldn't remove the planned card", async (req, res) => {
  const { changes } = await db.run(`DELETE FROM planned_pockets WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
  if (!changes) return res.status(404).json({ error: "That planned card isn't there anymore" });
  res.json({ message: 'Removed from the pocket' });
}));

module.exports = router;
