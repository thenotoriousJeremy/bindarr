// Many rows in as few statements as the columns allow: a restore or a large undo
// writes thousands, and each statement is a round trip (on a phone, across the
// app's bridge).
const db = require('../db');

// Parameters in one statement: under the 999 an older phone's SQLite takes.
const MAX_PARAMS = 900;
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

// Insert `rows` ({ column: value }) into `table`, in order. Answers each row's
// new id, which only holds for a plain INSERT: one statement numbers its rows
// consecutively, and "OR IGNORE" leaves gaps.
async function insertRows(table, rows, verb = 'INSERT') {
  const ids = [];
  for (let i = 0; i < rows.length;) {
    const names = Object.keys(rows[i]);
    const same = names.join(',');
    const most = Math.max(1, Math.floor(MAX_PARAMS / names.length));
    let end = i + 1;
    while (end < rows.length && end - i < most && Object.keys(rows[end]).join(',') === same) end++;
    const part = rows.slice(i, end);
    const holes = `(${names.map(() => '?').join(', ')})`;
    const { lastID } = await db.run(
      `${verb} INTO ${quoteIdent(table)} (${names.map(quoteIdent).join(', ')}) VALUES ${part.map(() => holes).join(', ')}`,
      part.flatMap(row => names.map(name => row[name]))
    );
    part.forEach((_, n) => ids.push(lastID - part.length + 1 + n));
    i = end;
  }
  return ids;
}

module.exports = { insertRows };
