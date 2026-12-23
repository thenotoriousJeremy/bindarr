// What earlier imports brought in, so that bringing a list in again, or the one another
// app writes a month later, adds only what is new.
//
// Every copy an import makes says so in its history (an 'added' event with `created`):
// what the list said of it, and which line that was. This is what a new list is held
// against, not what the copy is now: one regraded since, or changed to another printing,
// is still the copy its line is about. A copy in the trash, sold or undone is not here any
// more, so its line counts as new.
'use strict';
const db = require('../db');

// "PSA 9.5" for a slab, '' for a card that is none.
const gradeText = ({ grader, grade }) => (grader && grader !== 'Raw' ? `${grader} ${grade ?? ''}`.trim() : '');

// { cardOf(line), take(cardId, copy, n) }:
//   cardOf   the card a line became the last time, as its copy is now
//   take     how many of a row's `n` copies are here. Each copy counts once, so two rows of
//            the same card do not both find it. `copy.printing` null: the list does not
//            say, so any finish will do
async function importedBefore(userId) {
  const rows = await db.all(
    `SELECT e.card_id AS was, e.changes, c.card_id, c.language, c.grader, c.grade
       FROM collection_events e JOIN collection c ON c.id = e.entry_id AND c.user_id = e.user_id
      WHERE e.user_id = ? AND e.event = 'added' AND e.undone_at IS NULL AND e.changes LIKE '%"created"%'
      ORDER BY e.id`,
    [userId]
  );
  const byLine = new Map();
  const byCard = new Map();
  for (const row of rows) {
    const changes = JSON.parse(row.changes);
    // Splitting a stack makes a copy too, and writes no price paid.
    if (!changes.purchase_price) continue;
    const said = (field, now) => (Array.isArray(changes[field]) ? changes[field][1] : now);
    // Imports from before these were written say neither language, grade nor line.
    const copy = {
      printing: said('printing', null), condition: said('condition', null),
      language: said('language', row.language), grade: said('grade', gradeText(row)), taken: false,
    };
    const line = said('line', null);
    if (line) byLine.set(line, row.card_id);
    for (const id of new Set([row.was, row.card_id])) {
      if (!byCard.has(id)) byCard.set(id, []);
      byCard.get(id).push(copy);
    }
  }
  return {
    cardOf: (line) => byLine.get(line) || null,
    take(cardId, { printing, condition, language, grade }, n) {
      let here = 0;
      for (const copy of byCard.get(cardId) || []) {
        if (here >= n) break;
        if (copy.taken || copy.condition !== condition || copy.language !== language || copy.grade !== grade) continue;
        if (printing && copy.printing !== printing) continue;
        copy.taken = true;
        here++;
      }
      return here;
    },
  };
}

module.exports = { importedBefore, gradeText };
