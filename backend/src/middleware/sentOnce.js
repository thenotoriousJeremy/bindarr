// A change is done once, however often it is sent.
//
// The app keeps changes made without a connection and sends them later (frontend
// utils/waiting.js), and an answer can get lost on the way back: the client cannot tell
// that from a request that never arrived, and has to send it again. So each change
// carries a key of its own in X-Bindarr-Change. The key is written down before the change
// is made and its answer after, and the same key again gets that answer.
//
//   no row             the change is new: make it
//   a row, answered    the same answer once more
//   a row, no answer   409 change_running while the first is still being made. Later than
//                      that the server stopped half way: 409 change_unsure, since nothing
//                      can say whether it was done
//
// With X-Bindarr-Take-Back the client has changed its mind about a change it cannot tell
// the fate of. It is not made: the key is used up, so that it never will be, and the
// answer is { made: false }. Or it was made before: { made: true, answer }, for the client
// to undo it.
//
// A change that was refused leaves no row: nothing was done, and it may go next time.
'use strict';

const db = require('../db');

const HEADER = 'X-Bindarr-Change';
const BACK = 'X-Bindarr-Take-Back';
const KEY = /^[\w-]{8,64}$/;
// Longer than anyone's changes should have to wait.
const KEEP_DAYS = 90;
// Longer than any change takes.
const GIVE_UP_MS = Number(process.env.SENT_ONCE_GIVE_UP_MS) || 10 * 60 * 1000;

const running = new Set();

async function sentOnce(req, res, next) {
  const key = req.get(HEADER);
  if (!key || req.method === 'GET' || !req.user) return next();
  if (!KEY.test(key)) return res.status(400).json({ error: `${HEADER} is not a valid key` });

  const back = req.get(BACK) === '1';
  const mine = [req.user.id, key];
  const name = mine.join('/');
  const busy = () => res.status(409).json({ error: 'This change is still being saved', code: 'change_running' });
  if (running.has(name)) return busy();
  running.add(name);
  let givenUp = null;
  const over = () => { clearTimeout(givenUp); running.delete(name); };
  try {
    const { changes } = await db.run(`INSERT OR IGNORE INTO sent_changes (user_id, change_key) VALUES (?, ?)`, mine);
    if (!changes) {
      const before = await db.get(`SELECT status, answer_json FROM sent_changes WHERE user_id = ? AND change_key = ?`, mine);
      over();
      if (before && before.status != null) {
        const answer = JSON.parse(before.answer_json);
        const never = before.status === 410;
        if (back) return res.json(never ? { made: false } : { made: true, answer });
        return res.status(before.status).json(answer);
      }
      return res.status(409).json({ error: 'The server stopped during this change. Check whether it was saved.', code: 'change_unsure' });
    }
    if (back) {
      await db.run(`UPDATE sent_changes SET status = 410, answer_json = ? WHERE user_id = ? AND change_key = ?`,
        [JSON.stringify({ error: 'This change was undone', code: 'taken_back' }), ...mine]);
      over();
      return res.json({ made: false });
    }
  } catch (err) {
    over();
    console.error('Failed to note a change:', err);
    return res.status(500).json({ error: "Couldn't save the change" });
  }

  const answer = res.json.bind(res);
  res.json = (body) => {
    const done = res.statusCode < 400;
    (done
      ? db.run(`UPDATE sent_changes SET status = ?, answer_json = ? WHERE user_id = ? AND change_key = ?`, [res.statusCode, JSON.stringify(body ?? null), ...mine])
      : db.run(`DELETE FROM sent_changes WHERE user_id = ? AND change_key = ?`, mine)
    ).catch(err => console.error('Failed to keep the answer to a change:', err))
      .then(() => { over(); answer(body); });
    return res;
  };
  // The connection dropped, which stops nobody: the change is still being made, and is
  // answered above once it is. One that never is stays without an answer, and after a
  // while the row says that nobody knows.
  res.on('finish', over);
  res.on('close', () => {
    if (!running.has(name) || res.writableFinished) return;
    givenUp = setTimeout(over, GIVE_UP_MS);
    givenUp.unref?.();
  });
  return next();
}

const purgeSentChanges = () => db.run(`DELETE FROM sent_changes WHERE created_at < DATETIME('now', ?)`, [`-${KEEP_DAYS} days`]);

module.exports = { sentOnce, purgeSentChanges, HEADER, BACK };
