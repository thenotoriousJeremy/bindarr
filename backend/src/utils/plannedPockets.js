// Cards planned into pockets of binders arranged by hand (planned_pockets, #257): "this
// card goes in this pocket", before there is a copy to put there.
//
// A plan is for an exact printing (card_id) and a pocket of a page (compartment, pocket
// from 1). It is filled while a copy of that card sits in the pocket, and only shows as
// planned while one does not, so a copy that is deleted, sold or taken out leaves the
// plan where it was. Nothing removes a plan on its own: only the user does, or its page
// going (to the trash with it, by the foreign key).
//
// Plans count only while their binder is arranged by hand. A binder that sorts itself
// moves its cards, so its plans wait in the table until it is arranged by hand again.
const db = require('../db');

const pocketOf = (position) => Math.floor((position || 0) / 1000);

// The plans of these pages: Map of compartment id -> Map of pocket -> card id.
async function plansByPage(database, compartmentIds) {
  const pages = new Map();
  if (!compartmentIds.length) return pages;
  const rows = await database.all(
    `SELECT compartment_id, pocket, card_id FROM planned_pockets
      WHERE compartment_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(compartmentIds)]
  );
  for (const row of rows) {
    if (!pages.has(row.compartment_id)) pages.set(row.compartment_id, new Map());
    pages.get(row.compartment_id).set(row.pocket, row.card_id);
  }
  return pages;
}

// The pockets of a page that filing keeps for another card than `cardId`, and the first
// empty one it keeps for this card (or null). `used` is the Set of pockets with a card.
// Nothing on a binder that sorts itself.
async function pocketsFor(database, compartmentId, cardId, used) {
  const rows = await database.all(
    `SELECT p.pocket, p.card_id, cp.capacity FROM planned_pockets p
       JOIN compartments cp ON cp.id = p.compartment_id
       JOIN locations l ON l.id = cp.location_id
      WHERE p.compartment_id = ? AND l.sort_order = 'custom' AND l.type IN ('Binder', 'Toploader Binder')
      ORDER BY p.pocket`,
    [compartmentId]
  );
  const open = rows.filter(r => !used.has(r.pocket) && r.pocket <= r.capacity);
  const mine = open.find(r => r.card_id === cardId);
  return { mine: mine ? mine.pocket : null, others: new Set(open.filter(r => r !== mine).map(r => r.pocket)) };
}

// The pocket { compartment_id, pocket } of the user's, when it is one of a binder
// arranged by hand, with what is in it. Null otherwise.
async function handPocket(userId, place) {
  if (!place || !place.compartment_id || !(place.pocket >= 1)) return null;
  const page = await db.get(
    `SELECT 1 FROM compartments cp JOIN locations l ON l.id = cp.location_id
      WHERE cp.id = ? AND l.user_id = ? AND l.sort_order = 'custom' AND l.type IN ('Binder', 'Toploader Binder')`,
    [place.compartment_id, userId]
  );
  if (!page) return null;
  const cards = await db.all(
    `SELECT id, card_id FROM collection WHERE user_id = ? AND compartment_id = ? AND position >= ? AND position < ?`,
    [userId, place.compartment_id, place.pocket * 1000, (place.pocket + 1) * 1000]
  );
  const plan = await db.get(
    `SELECT * FROM planned_pockets WHERE compartment_id = ? AND pocket = ? AND user_id = ?`,
    [place.compartment_id, place.pocket, userId]
  );
  return { ...place, cards, plan: plan || null };
}

const movePlan = (id, to) => db.run(
  `UPDATE planned_pockets SET compartment_id = ?, pocket = ? WHERE id = ?`,
  [to.compartment_id, to.pocket, id]
);

// What two pockets show trades places, plans included. `from` gives up `leaving` (entry
// ids; none when it is a plan alone that moves) and `to` gives up `coming`. A plan goes
// along when it is what its pocket shows: nothing else there, or its own card, all of it
// leaving. A plan under some other card stays put. Call inside the transaction that moves
// the cards, before it does. False when a plan had nowhere to go.
async function exchangePlans(userId, from, to, { leaving = [], coming = [] } = {}) {
  const a = await handPocket(userId, from);
  const b = await handPocket(userId, to);
  if (!a || !b || (a.compartment_id === b.compartment_id && a.pocket === b.pocket)) return true;
  const goes = (side, ids) => {
    const { plan, cards } = side;
    if (!plan) return false;
    if (!cards.length) return true;
    const own = cards.filter(c => c.card_id === plan.card_id);
    return own.length > 0 && cards.every(c => ids.includes(c.id));
  };
  let aGoes = goes(a, leaving);
  let bGoes = goes(b, coming);
  // A card moved into the empty pocket planned for it fills that plan.
  if (bGoes && !b.cards.length && a.cards.some(c => leaving.includes(c.id) && c.card_id === b.plan.card_id)) bGoes = false;
  if (aGoes && b.plan && !bGoes) aGoes = false;
  if (bGoes && a.plan && !aGoes) bGoes = false;
  // Past the unique index: one of the two waits in a pocket no page has.
  if (aGoes) await movePlan(a.plan.id, { compartment_id: a.plan.compartment_id, pocket: -a.plan.id });
  if (bGoes) await movePlan(b.plan.id, a);
  if (aGoes) await movePlan(a.plan.id, b);
  return !a.plan || aGoes || !!leaving.length;
}

module.exports = { pocketOf, plansByPage, pocketsFor, handPocket, exchangePlans };
