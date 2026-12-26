// Where a pile of cards that are in no container goes, across all of the user's
// containers (POST /locations/put-away): each card's obvious place, or none when it is
// the owner's to choose.
//
// A place is obvious when one container fits the card better than every other. What makes
// it fit, most telling first:
//   - a slab box, for a graded card (and only for one);
//   - a pocket planned for this very card, or one the binder keeps for it;
//   - filing rules that take the card, which its owner wrote for cards like it;
//   - more copies of the card's set than any other container has;
//   - being for the card's game rather than for any.
// Two that fit as well as each other are a choice, not a guess. A box a deck lives in
// and a display shelf hold what their owner picked, so nothing goes there by itself; they
// are only offered.
const { FilingPlan, locationAcceptsCard, loadCompartments, fixedSlotRanges, fixedSlotFor } = require('./compartmentSort');
const { LEGACY_GAME } = require('./games');

const PICKED_BY_HAND = ['Deck Box', 'Display Shelf / Stand'];
const SLABS = 'Graded Slab Box';

const isGraded = (card) => !!card.grader && card.grader !== 'Raw';
const setKey = (card) => `${card.game || LEGACY_GAME}|${card.set_id || ''}`;

function hasRules(location) {
  if (location.rule_type !== 'compound' || !location.rule_config) return false;
  try {
    const config = typeof location.rule_config === 'string' ? JSON.parse(location.rule_config) : location.rule_config;
    return (Array.isArray(config) ? config : config.rules || []).length > 0;
  } catch { return false; }
}

const better = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

// How many copies of each set each container holds: Map of location id -> Map of set -> n.
async function setsHeld(database, userId) {
  const rows = await database.all(
    `SELECT c.location_id, cc.game, cc.set_id, SUM(COALESCE(c.quantity, 1)) AS n
       FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.location_id IS NOT NULL
      GROUP BY c.location_id, cc.game, cc.set_id`, [userId]);
  const held = new Map();
  for (const row of rows) {
    if (!held.has(row.location_id)) held.set(row.location_id, new Map());
    held.get(row.location_id).set(setKey(row), row.n);
  }
  return held;
}

// `entries` in the order they are to be put away: each is placed as if the ones before it
// were already in. Resolves { places: [{ entry, recommended, choices }], plan }, where
// `recommended` is a FilingPlan recommendation or null, and `choices` the ids of the
// containers it could go in.
async function planPutAway(database, userId, entries) {
  const locations = await database.all(`SELECT * FROM locations WHERE user_id = ? AND locked = 0 ORDER BY id`, [userId]);
  const held = await setsHeld(database, userId);
  const plan = new FilingPlan(database);
  const containers = [];
  for (const location of locations) {
    // Only the ones a card of the pile could go in are read whole.
    if (!entries.some(entry => locationAcceptsCard(location, entry))) continue;
    const compartments = await loadCompartments(database, location.id, userId);
    if (!compartments.length) continue;
    const container = await plan.load(location, { compartments });
    containers.push({
      container, location,
      rules: hasRules(location),
      ranges: fixedSlotRanges(location.fixed_slots),
      sets: held.get(location.id) || new Map(),
    });
  }

  const places = entries.map((entry) => {
    const found = [];
    for (const one of containers) {
      const { location } = one;
      if (location.type === SLABS && !isGraded(entry)) continue;
      const recommended = plan.within(one.container, entry);
      if (!recommended) continue;
      found.push({
        location, recommended, one,
        fit: [
          location.type === SLABS ? 1 : 0,
          recommended.planned || (one.ranges && fixedSlotFor(entry, one.ranges) && /^Fixed slot/.test(recommended.reason || '')) ? 1 : 0,
          one.rules ? 1 : 0,
          one.sets.get(setKey(entry)) || 0,
          location.game && location.game !== 'any' ? 1 : 0,
        ],
      });
    }
    const choices = found.map(f => f.location.id);
    const ranked = found.filter(f => !PICKED_BY_HAND.includes(f.location.type)).sort((a, b) => better(b.fit, a.fit));
    const obvious = ranked.length > 0 && (ranked.length === 1 || better(ranked[0].fit, ranked[1].fit) > 0) ? ranked[0] : null;
    if (!obvious) return { entry, recommended: null, choices };
    plan.commit(entry, obvious.recommended);
    obvious.one.sets.set(setKey(entry), (obvious.one.sets.get(setKey(entry)) || 0) + (entry.quantity || 1));
    return { entry, recommended: { ...obvious.recommended, location_name: obvious.location.name, location_type: obvious.location.type }, choices };
  });
  return { places, plan };
}

module.exports = { planPutAway };
