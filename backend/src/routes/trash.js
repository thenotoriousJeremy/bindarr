const express = require('express');
const trash = require('../utils/trash');
const { route } = require('../utils/route');
const { dealtBatches } = require('../members/privacy');

// What was deleted, by batch (utils/trash.js). Mounted at
// /api/collection/trash ahead of the collection router, whose DELETE
// /collection/:id would otherwise take DELETE /collection/trash as an entry id.
const router = express.Router();

// What somebody helping with the collection does not see in it, deleted or not.
const PRIVATE_KINDS = new Set(['note', 'person', 'channel']);

// The trash as whoever asks may see it. What a helper does not see, they cannot restore.
async function trashFor(req) {
  const list = await trash.list(req.user.id);
  if (!req.sharedWith) return list;
  const dealt = await dealtBatches(req.user.id);
  return {
    ...list,
    batches: list.batches.filter(batch => !dealt.has(batch.batch_id)),
    items: list.items.filter(item => !PRIVATE_KINDS.has(item.kind)),
  };
}

router.get('/', route("Couldn't load your trash", async (req, res) => {
  res.json(await trashFor(req));
}));

router.post('/:batch/restore', route("Couldn't restore the cards", async (req, res) => {
  let result = { found: false };
  const seen = req.sharedWith ? await trashFor(req) : null;
  if (!seen || [...seen.batches, ...seen.items].some(one => one.batch_id === req.params.batch)) {
    result = await trash.restore(req.params.batch, req.user.id);
  }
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
