// Cards typed in by hand, for games and sets no provider has (#221, #212).
//
// The catalogue is instance-wide, like every other card: any signed-in user can
// add to it, and what one adds the others can find and collect. Changing or
// deleting a card is for whoever created it, or an admin.
//
// Plain SQL and no network, so the phone runs it too (routes/mounts.js).
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const cardArt = require('../cardArt');
const customApi = require('../customApi');
const languages = require('../utils/languages');
const library = require('../finder/library');
const { route, Refusal } = require('../utils/route');
const { referencingTables, deleteUnreferenced } = require('../utils/cardReferences');

const router = express.Router();

const LIMITS = { name: 200, set_name: 100, number: 30, rarity: 50, type: 50 };

// The fields of a request, over `base` (the card being edited), trimmed and
// bounded. { card } or { error }.
function readCard(body, base = {}) {
  const card = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    let value = body[field] === undefined ? base[field] : body[field];
    if (value == null) value = '';
    if (typeof value === 'number') value = String(value);
    if (typeof value !== 'string') return { error: `${field} must be text` };
    value = value.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
    if (value.length > max) return { error: `${field} can have up to ${max} characters` };
    card[field] = value;
  }
  if (!card.name || !card.set_name) return { error: 'Enter a name and a set' };
  const language = body.language === undefined ? base.language : body.language;
  card.language = languages.toName(language);
  return { card };
}

const creatorOf = async (cardId) => (await db.get(`SELECT created_by FROM custom_cards WHERE card_id = ?`, [cardId]))?.created_by;

const isAdmin = (user) => user.role === 'admin' && !user.via_api_key;
const mayEdit = async (user, cardId) => isAdmin(user) || (await creatorOf(cardId)) === user.id;

// Set names to suggest while typing one.
router.get('/sets', async (req, res) => {
  try {
    res.json(await db.all(`SELECT id, name, total FROM sets WHERE game = 'custom' ORDER BY name`));
  } catch (error) {
    console.error('Listing custom sets failed:', error.message);
    res.status(500).json({ error: "Couldn't load the sets" });
  }
});

// Every card of a set that this user may delete and nothing refers to. The rest
// stay, counted by why. The set goes with its last card (customApi.syncSet).
router.delete('/sets/:id', route("Couldn't delete the set", async (req, res) => {
  const setId = req.params.id;
  const tables = (await referencingTables()).filter(t => t !== 'collection_events'); // as for one card
  const result = await db.withTransaction(async () => {
    const cards = await db.all(
      `SELECT k.id, c.created_by FROM card_cache k LEFT JOIN custom_cards c ON c.card_id = k.id
       WHERE k.game = 'custom' AND k.set_id = ?`, [setId]
    );
    if (!cards.length) throw new Refusal(404, "Couldn't find that set");
    const mine = cards.filter(c => isAdmin(req.user) || c.created_by === req.user.id).map(c => c.id);
    const { removed, kept } = await deleteUnreferenced(mine, tables);
    if (removed.length) await customApi.syncSet(setId);
    return { removed, in_use: kept.length, not_yours: cards.length - mine.length };
  });
  if (result.removed.length) library.forget('custom');
  for (const id of result.removed) cardArt.remove(id);
  res.json({ deleted: result.removed.length, in_use: result.in_use, not_yours: result.not_yours });
}));

// One card as the form edits it, and whether this user may.
router.get('/:id', async (req, res) => {
  try {
    const card = await customApi.getCardById(req.params.id);
    if (!card) return res.status(404).json({ error: "Couldn't find that card" });
    res.json({
      id: card.id, name: card.name, set_name: card.set_name, number: card.number, rarity: card.rarity,
      type: card.supertype, language: card.language, can_edit: await mayEdit(req.user, card.id),
    });
  } catch (error) {
    console.error(`Reading custom card ${req.params.id} failed:`, error.message);
    res.status(500).json({ error: "Couldn't read the card" });
  }
});

// A card with the same set, number and name is that card: it comes back with
// `existing` set, rather than a second one being made.
router.post('/', async (req, res) => {
  const { card, error } = readCard(req.body);
  if (error) return res.status(400).json({ error });
  try {
    const result = await db.withTransaction(async () => {
      const set_id = customApi.setIdFor(card.set_name);
      const same = await customApi.findCard({ set_id, name: card.name, number: card.number });
      if (same) return { card: same, existing: true };
      const id = `custom-${crypto.randomUUID()}`;
      await customApi.saveCard({ ...card, id, set_id, set_name: await customApi.setNameFor(set_id, card.set_name) });
      await db.run(`INSERT INTO custom_cards (card_id, created_by) VALUES (?, ?)`, [id, req.user.id]);
      await customApi.syncSet(set_id);
      return { card: await customApi.getCardById(id), existing: false };
    });
    if (!result.existing) await require('../utils/compartmentSort').loadSetsCache(db);
    res.status(result.existing ? 200 : 201).json({ ...result.card, owned_qty: 0, existing: result.existing });
  } catch (err) {
    console.error('Creating a custom card failed:', err);
    res.status(500).json({ error: "Couldn't create the card" });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const old = await customApi.getCardById(req.params.id);
    if (!old) return res.status(404).json({ error: "Couldn't find that card" });
    if (!(await mayEdit(req.user, old.id))) {
      return res.status(403).json({ error: 'Only the person who made this card or an admin can change it' });
    }
    const { card, error } = readCard(req.body, { ...old, type: old.supertype });
    if (error) return res.status(400).json({ error });
    const saved = await db.withTransaction(async () => {
      const set_id = customApi.setIdFor(card.set_name);
      const same = await customApi.findCard({ set_id, name: card.name, number: card.number });
      if (same && same.id !== old.id) return null;
      const set_name = set_id === old.set_id ? card.set_name : await customApi.setNameFor(set_id, card.set_name);
      await customApi.saveCard({ ...card, id: old.id, set_id, set_name });
      // Respelling a set renames it for every card in it.
      await db.run(`UPDATE card_cache SET set_name = ? WHERE game = 'custom' AND set_id = ?`, [set_name, set_id]);
      await db.run(`UPDATE sets SET name = ? WHERE game = 'custom' AND id = ?`, [set_name, set_id]);
      await customApi.syncSet(set_id);
      if (set_id !== old.set_id) await customApi.syncSet(old.set_id);
      return customApi.getCardById(old.id);
    });
    if (!saved) return res.status(409).json({ error: 'That set already has a card with this name and number' });
    await require('../utils/compartmentSort').loadSetsCache(db);
    library.forget('custom'); // the search box keeps names in memory
    res.json(saved);
  } catch (err) {
    console.error(`Updating custom card ${req.params.id} failed:`, err);
    res.status(500).json({ error: "Couldn't save the card" });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const old = await customApi.getCardById(req.params.id);
    if (!old) return res.status(404).json({ error: "Couldn't find that card" });
    if (!(await mayEdit(req.user, old.id))) {
      return res.status(403).json({ error: 'Only the person who made this card or an admin can delete it' });
    }
    // Copy history is a log of copies, not a holder of the card: counting it
    // would keep a card nobody has any more for good.
    const tables = (await referencingTables()).filter(t => t !== 'collection_events');
    const removed = await db.withTransaction(async () => {
      const result = await deleteUnreferenced([old.id], tables);
      if (result.removed.length) await customApi.syncSet(old.set_id);
      return result.removed.length > 0;
    });
    if (!removed) {
      return res.status(409).json({
        error: "You can't delete this card while it's in a collection, list, deck or the trash",
        code: 'card_in_use',
      });
    }
    library.forget('custom');
    cardArt.remove(old.id);
    res.json({ success: true });
  } catch (err) {
    console.error(`Deleting custom card ${req.params.id} failed:`, err);
    res.status(500).json({ error: "Couldn't delete the card" });
  }
});

module.exports = router;
