const express = require('express');
const { listTrash, restoreBatch, emptyTrash } = require('../utils/collectionTrash');
const { route } = require('../utils/route');

// Deleted copies, by batch (utils/collectionTrash.js). Mounted at
// /api/collection/trash ahead of the collection router, whose DELETE
// /collection/:id would otherwise take DELETE /collection/trash as an entry id.
const router = express.Router();

router.get('/', route('Failed to load trash', async (req, res) => {
  res.json({ batches: await listTrash(req.user.id) });
}));

router.post('/:batch/restore', route('Failed to restore cards', async (req, res) => {
  const result = await restoreBatch(req.params.batch, req.user.id);
  if (!result.found) return res.status(404).json({ error: 'Trash batch not found' });
  res.json({ restored: result.restored, skipped: result.skipped, unsorted: result.unsorted, wishlisted: result.wishlisted });
}));

router.delete('/:batch', route('Failed to delete from trash', async (req, res) => {
  const removed = await emptyTrash(req.user.id, req.params.batch);
  if (removed === 0) return res.status(404).json({ error: 'Trash batch not found' });
  res.json({ removed });
}));

router.delete('/', route('Failed to empty trash', async (req, res) => {
  res.json({ removed: await emptyTrash(req.user.id) });
}));

module.exports = router;
