const express = require('express');
const trash = require('../utils/trash');
const { route } = require('../utils/route');

// What was deleted, by batch (utils/trash.js). Mounted at
// /api/collection/trash ahead of the collection router, whose DELETE
// /collection/:id would otherwise take DELETE /collection/trash as an entry id.
const router = express.Router();

router.get('/', route("Couldn't load your trash", async (req, res) => {
  res.json(await trash.list(req.user.id));
}));

router.post('/:batch/restore', route("Couldn't restore the cards", async (req, res) => {
  const result = await trash.restore(req.params.batch, req.user.id);
  if (!result.found) return res.status(404).json({ error: "That's not in the trash anymore" });
  res.json({ restored: result.restored, skipped: result.skipped, unsorted: result.unsorted, wishlisted: result.wishlisted, item: result.item });
}));

router.delete('/:batch', route("Couldn't delete it for good", async (req, res) => {
  const removed = await trash.forget(req.user.id, req.params.batch);
  if (removed === 0) return res.status(404).json({ error: "That's not in the trash anymore" });
  res.json({ removed });
}));

router.delete('/', route("Couldn't empty your trash", async (req, res) => {
  res.json({ removed: await trash.forget(req.user.id) });
}));

module.exports = router;
