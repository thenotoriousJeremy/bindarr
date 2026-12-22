// What the bulk actions share: the refusal they throw, and reads and writes over
// a selection of ids, in chunks.
const db = require('../../db');
const { chunks, holes } = require('./shared');

// A refused action, with its status. Thrown inside a transaction, it rolls it back.
class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// The user's rows among `ids`, chunk by chunk. `sql` selects FROM collection c with
// its WHERE ending in "c.id IN (%IDS%) AND c.user_id = ?".
async function selectOwned(sql, ids, userId) {
  const rows = [];
  for (const part of chunks(ids)) {
    rows.push(...await db.all(sql.replace('%IDS%', holes(part)), [...part, userId]));
  }
  return rows;
}

// One UPDATE per chunk of ids; returns the rows changed.
async function updateOwned(setSql, setParams, ids, userId) {
  let changes = 0;
  for (const part of chunks(ids)) {
    const result = await db.run(`UPDATE collection SET ${setSql} WHERE id IN (${holes(part)}) AND user_id = ?`, [...setParams, ...part, userId]);
    changes += result.changes;
  }
  return changes;
}

// Set one column to a value per row: { id: value }, as CASE updates in chunks.
async function updateEach(column, valuesById, userId) {
  const entries = [...valuesById];
  for (let i = 0; i < entries.length; i += 100) {
    const part = entries.slice(i, i + 100);
    await db.run(
      `UPDATE collection SET ${column} = CASE id ${part.map(() => 'WHEN ? THEN ?').join(' ')} END
        WHERE id IN (${holes(part)}) AND user_id = ?`,
      [...part.flat(), ...part.map(([id]) => id), userId]
    );
  }
}

module.exports = { Refusal, selectOwned, updateOwned, updateEach };
