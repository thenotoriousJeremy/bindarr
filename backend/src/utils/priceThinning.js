// Keeps every price for PRICE_HISTORY_DAILY_DAYS days (default 90) and one a week
// before that.
//
// Removing a price cannot be undone, so this is only ever called straight after a
// backup that was verified and stored (backup.runScheduledBackup). Anything that
// takes no such backup keeps every price: backups switched off or failing, a full
// disk, and the phone app, which has no scheduled backup.
//
// What stays, per card and currency (the chart reads one currency at a time):
// everything inside the window, the last price of each week before it, and the
// first price there is. The chart draws "the last price at or before a date", so
// the last one of a week is the one that keeps it right, inside the window too.
'use strict';

const db = require('../db');

const DEFAULT_DAILY_DAYS = 90;
// Cards per transaction. The lock is released between batches, so a request waits
// for one batch at most, and stopping loses nothing.
const CARDS_PER_BATCH = 25;

// PRICE_HISTORY_DAILY_DAYS: whole days, 0 keeps every price. A value that cannot be
// read keeps every price too: guessing would delete what someone meant to keep.
function dailyDays(raw = process.env.PRICE_HISTORY_DAILY_DAYS) {
  const text = String(raw === undefined ? '' : raw).trim();
  if (!text) return { days: DEFAULT_DAILY_DAYS };
  if (!/^\d{1,6}$/.test(text)) {
    return { days: 0, warning: `PRICE_HISTORY_DAILY_DAYS="${raw}" is not a whole number of days, so every price is kept.` };
  }
  return { days: Number(text) };
}

let stopped = false;
// Shutdown: finish the batch in hand and start no other.
const stop = () => { stopped = true; };

async function thinPriceHistory({ days = dailyDays().days, cardsPerBatch = CARDS_PER_BATCH } = {}) {
  if (!(days > 0)) return { removed: 0 };
  const { cutoff } = await db.get(`SELECT datetime('now', ?) AS cutoff`, [`-${days} days`]);
  if (!cutoff) return { removed: 0 };
  // An applied card-id migration can still be undone, which hands the old id back
  // the points it had. Its own points and the card's other points are thinned
  // apart, so neither side loses a week to the other.
  const migrated = !!(await db.get(`SELECT 1 FROM pokemon_id_migration_runs WHERE reverted_at IS NULL LIMIT 1`));
  const migrationKey = migrated ? `,
    (SELECT COUNT(*) FROM pokemon_id_migration_runs r
      WHERE r.reverted_at IS NULL AND julianday(r.started_at) <= julianday(p.recorded_at)),
    EXISTS (SELECT 1 FROM kept k WHERE k.new_id = p.card_id AND k.ref = p.recorded_at)` : '';

  let after = '';
  let removed = 0;
  while (!stopped) {
    const cards = (await db.all(
      `SELECT card_id FROM price_history WHERE card_id > ? AND recorded_at < ?
        GROUP BY card_id ORDER BY card_id LIMIT ?`,
      [after, cutoff, cardsPerBatch]
    )).map(r => r.card_id);
    if (!cards.length) break;
    after = cards[cards.length - 1];
    const marks = cards.map(() => '?').join(',');
    const kept = migrated ? `WITH kept AS MATERIALIZED (
      SELECT u.new_id, u.ref FROM pokemon_id_migration_undo u
        JOIN pokemon_id_migration_runs r ON r.id = u.run_id AND r.reverted_at IS NULL
       WHERE u.tbl = 'price_history' AND u.action = 'keep' AND u.new_id IN (${marks})) ` : '';
    // Weeks start on Monday, counted from Monday 3 January 2000. A date SQLite
    // cannot read is left alone.
    const { changes } = await db.withTransaction(() => db.run(
      `${kept}DELETE FROM price_history WHERE (card_id, recorded_at) IN (
         SELECT card_id, recorded_at FROM (
           SELECT p.card_id, p.recorded_at,
                  ROW_NUMBER() OVER (PARTITION BY p.card_id, p.currency,
                    CAST((julianday(p.recorded_at) - julianday('2000-01-03')) / 7 AS INTEGER)${migrationKey}
                    ORDER BY p.recorded_at DESC) AS from_week_end,
                  ROW_NUMBER() OVER (PARTITION BY p.card_id, p.currency ORDER BY p.recorded_at) AS from_first
             FROM price_history p
            WHERE p.card_id IN (${marks}) AND p.recorded_at < ? AND julianday(p.recorded_at) IS NOT NULL
         ) WHERE from_week_end > 1 AND from_first > 1)`,
      [...(migrated ? cards : []), ...cards, cutoff]
    ));
    removed += changes;
    await new Promise(resolve => setImmediate(resolve));
  }
  return { removed };
}

// After a scheduled backup. Never throws: the backup it follows has succeeded.
async function thinAfterBackup() {
  const { days, warning } = dailyDays();
  if (warning) console.warn(warning);
  try {
    const { removed } = await thinPriceHistory({ days });
    if (removed) console.log(`Price history: ${removed} price(s) older than ${days} days removed, keeping the last of each week.`);
  } catch (err) {
    console.error(`Thinning the price history failed: ${err.message}`);
  }
}

module.exports = { DEFAULT_DAILY_DAYS, dailyDays, thinPriceHistory, thinAfterBackup, stop };
