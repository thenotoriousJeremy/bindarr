// Every copy a user owns, with what Home and the Sets page read of its card.
//
// Those pages ask several questions at once, and each used to read the whole
// collection for itself. They now share one read. It is kept only while nothing
// has been written to the database: writeCount() moves with every write this
// process makes (cards, prices, rates, settings, anything), and data_version
// when another connection commits. Either one moving reads again, so an answer
// is never older than the last write.
const db = require('../db');
const { OWNED_SQL } = require('./collectionMetrics');

// How long an unused read stays in memory.
const KEEP_MS = 30 * 1000;
const reads = new Map();

async function writeStamp() {
  const others = await db.get('PRAGMA data_version');
  return `${db.writeCount()}|${others?.data_version}`;
}

const read = (userId, games) => db.all(`
  SELECT c.id, c.quantity, c.purchase_price, c.added_at, c.printing, c.condition, c.card_id, c.market_value, c.language,
    c.grader, c.proxy, c.location_id,
    cc.name, cc.printed_name, cc.types, cc.subtypes, cc.supertype, cc.game, cc.rarity, cc.set_name, cc.set_id, cc.number, cc.image_url,
    cc.language AS card_language, cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition,
    cc.price_etched, cc.price_avg1, cc.price_avg7, cc.price_avg30, cc.price_currency, cc.price_source,
    l.name as location_name
  FROM collection c
  JOIN card_cache cc ON c.card_id = cc.id
  LEFT JOIN locations l ON c.location_id = l.id
  WHERE c.user_id = ? AND ${OWNED_SQL}${games.length ? ` AND cc.game IN (${games.map(() => '?').join(', ')})` : ''}
`, [userId, ...games]);

// The copies of the games asked for (utils/games asked; none named is all of
// them), one read per choice of games. The rows are shared between requests:
// read them, never change them.
async function ownedCopies(userId, asked = []) {
  const stamp = await writeStamp();
  const key = `${userId}|${[...asked].sort()}`;
  let entry = reads.get(key);
  if (!entry || entry.stamp !== stamp) {
    entry = { stamp, rows: read(userId, asked) };
    reads.set(key, entry);
    const failed = entry;
    entry.rows.catch(() => { if (reads.get(key) === failed) reads.delete(key); });
  }
  clearTimeout(entry.timer);
  const kept = entry;
  entry.timer = setTimeout(() => { if (reads.get(key) === kept) reads.delete(key); }, KEEP_MS);
  entry.timer.unref?.();
  return entry.rows;
}

module.exports = { ownedCopies };
