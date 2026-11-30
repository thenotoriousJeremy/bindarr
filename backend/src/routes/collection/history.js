// A copy's history, and undoing an edit (utils/collectionHistory.js).
//
//   GET  /collection/:id/history          the copy's events, newest first
//   POST /collection/history/:batch/undo  put one action's changes back
const { entryHistory, undoBatch, BATCH_ID } = require('../../utils/collectionHistory');

async function getHistory(req, res, next) {
  if (!/^\d+$/.test(req.params.id)) return next();
  try {
    const limit = Number(req.query.limit) || 100;
    res.json({ events: await entryHistory(req.user.id, Number(req.params.id), { limit }) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to load the history' });
  }
}

async function undo(req, res) {
  if (!BATCH_ID.test(req.params.batch)) return res.status(400).json({ error: 'Invalid batch id' });
  try {
    const result = await undoBatch(req.user.id, req.params.batch);
    if (!result || !result.found) return res.status(404).json({ error: 'Nothing to undo', code: 'undo_not_found' });
    res.json(result);
  } catch (error) {
    console.error('Undo failed:', error);
    res.status(500).json({ error: 'Failed to undo' });
  }
}

function register(router) {
  router.get('/collection/:id/history', getHistory);
  router.post('/collection/history/:batch/undo', undo);
}

module.exports = { register };
