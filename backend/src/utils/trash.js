// The trash as one thing: deleted copies (collectionTrash.js) and everything else that
// was deleted (thingTrash.js). A batch is of one or the other, and its id says nothing
// about which.
const { TRASH_DAYS, listTrash, restoreBatch, emptyTrash, purgeExpiredTrash } = require('./collectionTrash');
const { listThings, restoreThing, forgetThings, purgeExpiredThings } = require('./thingTrash');

// `batches` are copies, `items` everything else: an app from before there was anything
// else reads `batches` alone, and expects cards in each.
async function list(userId) {
  return { days: TRASH_DAYS, batches: await listTrash(userId), items: await listThings(userId) };
}

async function restore(batchId, userId) {
  const item = await restoreThing(batchId, userId);
  if (item) return { found: true, restored: 1, skipped: 0, unsorted: 0, wishlisted: 0, item };
  return restoreBatch(batchId, userId);
}

// Delete for good: one batch, or everything of the user's. Answers how many went.
async function forget(userId, batchId = null) {
  return (await emptyTrash(userId, batchId)) + (await forgetThings(userId, batchId));
}

// Everyone's batches past the retention window. Answers how many copies and things.
async function purgeExpired(days = TRASH_DAYS) {
  return (await purgeExpiredTrash(days)) + (await purgeExpiredThings(days));
}

module.exports = { list, restore, forget, purgeExpired };
