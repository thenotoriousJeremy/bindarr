// A copy's history, and undoing an edit (utils/collectionHistory.js).
//
//   GET  /collection/:id/history          the copy's events, newest first
//   POST /collection/history/:batch/undo  put one action's changes back
const { withoutDeals } = require('../../members/privacy');
const { entryHistory, undoBatch, BATCH_ID } = require('../../utils/collectionHistory');
const { route } = require('../../utils/route');

const getHistory = route("Couldn't load the history", async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const limit = Number(req.query.limit) || 100;
  res.json({ events: withoutDeals(req, await entryHistory(req.user.id, Number(req.params.id), { limit })) });
});

const undo = route("Couldn't undo that", async (req, res) => {
  if (!BATCH_ID.test(req.params.batch)) return res.status(400).json({ error: 'Invalid batch id' });
  const result = await undoBatch(req.user.id, req.params.batch);
  if (!result || !result.found) return res.status(404).json({ error: 'Nothing to undo', code: 'undo_not_found' });
  res.json(result);
});

function register(router) {
  router.get('/collection/:id/history', getHistory);
  router.post('/collection/history/:batch/undo', undo);
}

module.exports = { register };
