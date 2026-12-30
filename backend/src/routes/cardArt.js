const express = require('express');
const db = require('../db');
const cardArt = require('../cardArt');
const { authenticateToken, requireAdmin, artUploadLimiter } = require('../middleware/auth');
const { sendFileAt } = require('../utils/sendFileAt');
const { route } = require('../utils/route');

const router = express.Router();

// Reads are unauthenticated on purpose. A shared collection (/api/shared/:token)
// is a public page that renders card images, so gating art behind a session would
// break exactly the view that has no session. Nothing here is user data: it is
// card art, keyed by a public card id.

// Which cards have art. Fetched once by the frontend so a grid of 500 cards does
// not fire 500 speculative image requests to find out.
router.get('/index', (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=0, must-revalidate');
    res.json({ ids: cardArt.listIds() });
  } catch (error) {
    console.error('Failed to list card art:', error.message);
    res.json({ ids: [] }); // a broken index must not blank every card image
  }
});

// The art itself. must-revalidate rather than a long max-age: replacing art is a
// normal thing to do here, and a stale year-long cache would hide the fix.
router.get('/:cardId.png', (req, res) => {
  const file = cardArt.resolve(req.params.cardId);
  if (!file) return res.status(404).json({ error: 'This card has no uploaded picture' });
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  sendFileAt(res, file);
});

// Everything below changes files on disk. Admin-only: the art is instance-wide
// and shown to every user (and on public share pages), so a member replacing it
// would be editing what everybody else sees. The one exception is a custom card,
// whose picture is its creator's to give, like the rest of what they typed.
async function mayEditArt(req, res, next) {
  const { cardId } = req.params;
  if (req.user.role === 'admin' || !cardId.startsWith('custom-')) return requireAdmin(req, res, next);
  try {
    const row = await db.get(`SELECT created_by FROM custom_cards WHERE card_id = ?`, [cardId]);
    if (row && row.created_by === req.user.id) return next();
  } catch (error) {
    console.error('Card art permission check failed:', error.message);
    return res.status(500).json({ error: "Couldn't check that card" });
  }
  return requireAdmin(req, res, next);
}
// Somebody helping with a collection gives a card a picture, but does not replace one:
// the old one would be gone.
function keepPicture(req, res, next) {
  if (!req.sharedWith || !cardArt.isUserArt(req.params.cardId)) return next();
  return res.status(403).json({ error: "Only the collection's owner can do this", code: 'owner_only' });
}
// Members' uploads are limited, like their binder artwork.
const limitMembers = (req, res, next) => (req.user.role === 'admin' ? next() : artUploadLimiter(req, res, next));

// The upload's own parser, here behind the permission gate rather than in server.js:
// this router sits above the /api gate, so a parser there would read anyone's
// body before they signed in. The image is up to cardArt.MAX_UPLOAD_BYTES, which
// base64 inflates by a third, and the global 1 MB limit used to refuse anything
// over about 786 KB of it.
const artJson = express.json({ limit: Math.ceil(cardArt.MAX_UPLOAD_BYTES * 4 / 3) + 64 * 1024 });
function parseArt(req, res, next) {
  artJson(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: `That picture is over ${Math.round(cardArt.MAX_UPLOAD_BYTES / (1024 * 1024))} MB` });
    }
    return res.status(400).json({ error: "Couldn't read that file" });
  });
}

// Upload art for a card. Body: { image: "data:image/png;base64,..." }.
router.post('/:cardId', authenticateToken, mayEditArt, keepPicture, limitMembers, parseArt, async (req, res) => {
  const { cardId } = req.params;
  if (!cardArt.isValidId(cardId)) {
    return res.status(400).json({ error: 'Invalid card id' });
  }
  try {
    // Only cards the instance actually knows about. Without this the endpoint is
    // an open write-anything-shaped-like-an-id bucket, and the art would never be
    // displayed anyway since nothing references that id.
    const known = await db.get(`SELECT id FROM card_cache WHERE id = ?`, [cardId]);
    if (!known) return res.status(404).json({ error: 'Unknown card' });

    const raw = String(req.body?.image || '');
    const b64 = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
    if (!b64) return res.status(400).json({ error: 'Pick a picture first' });

    const buffer = Buffer.from(b64, 'base64');
    const saved = await cardArt.save(cardId, buffer);
    res.json({ success: true, url: `/api/card-art/${cardId}.png`, ...saved });
  } catch (error) {
    console.error('Card art upload failed:', error.message);
    // The sharp/decoder detail stays in the log: it names internals, not anything
    // the uploader can act on.
    res.status(400).json({ error: "Couldn't read that picture" });
  }
});

// Drop this instance's copy, falling back to bundled art if the repo has some.
router.delete('/:cardId', authenticateToken, mayEditArt, route("Couldn't delete the picture", (req, res) => {
  const removed = cardArt.remove(req.params.cardId);
  if (!removed) return res.status(404).json({ error: 'This card has no uploaded picture' });
  res.json({ success: true, hasBundled: !!cardArt.resolve(req.params.cardId) });
}));

// For test/invariants.test.js, which checks every write goes through it.
router.mayEditArt = mayEditArt;

module.exports = router;
