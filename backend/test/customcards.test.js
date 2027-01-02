// Custom cards (#221, #212): cards of games and sets no provider has, typed in by
// hand and living in card_cache like any other. Who may create, change and delete
// them, who may give one a picture, and that search, the add route, set
// completion, export/import and a full backup treat them as cards. No network:
// every outgoing request is recorded and refused.
//
// Real routers on an express app, real temporary database. Run:
// `node test/customcards.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bindarr-customcards-${process.pid}-`));
process.env.DB_PATH = path.join(dir, 'bindarr.db');
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const requests = [];
require('axios').Axios.prototype.request = async function (config) {
  requests.push(`${config?.baseURL || this.defaults.baseURL || ''}${config?.url || ''}`);
  throw new Error('network disabled in customcards.test.js');
};

const express = require('express');
const db = require('../src/db');
const { hashSessionToken } = require('../src/utils/authHelpers');
const games = require('../src/utils/games');
const customApi = require('../src/customApi');

let base;
async function call(user, method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${user.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: json, text };
}

async function signIn(username, role) {
  const { lastID } = await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', ?, ?)`, [username, role, `share-${username}`]
  );
  const token = `token-${username}`;
  await db.run(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATETIME('now', '+1 day'))`, [hashSessionToken(token), lastID]);
  return { id: lastID, token };
}

async function main() {
  await db.initDb();
  const admin = await signIn('boss', 'admin');
  const ash = await signIn('ash', 'member');
  const misty = await signIn('misty', 'member');

  const app = express();
  // As server.js: card art parses its own body, the restore has its own limit.
  const json = express.json({ limit: '10mb' });
  app.use((req, res, next) => (req.path.startsWith('/api/card-art') ? next() : json(req, res, next)));
  app.use('/api/card-art', require('../src/routes/cardArt'));
  app.use('/api', require('../src/middleware/auth').authenticateToken);
  app.use('/api/custom-cards', require('../src/routes/customCards'));
  app.use('/api/set-completion', require('../src/routes/setCompletion'));
  app.use('/api', require('../src/routes/collection'));
  app.use('/api', require('../src/routes/importExport'));
  app.use('/api', require('../src/routes/backup'));
  app.use('/api/sets', require('../src/routes/sets'));
  const server = app.listen(0);
  base = `http://localhost:${server.address().port}`;

  try {
    // --- the registry entry ---------------------------------------------------
    for (const feature of ['prices', 'grading', 'gradedPrices', 'decks']) {
      assert.strictEqual(games.hasFeature('custom', feature), false, `custom has no ${feature}`);
    }
    // Scanned from a catalog built here, of the cards and their art (customcardscan.test.js).
    assert.strictEqual(games.hasFeature('custom', 'scan'), true);
    assert.strictEqual(games.scansLocally('custom'), true);
    assert.strictEqual(games.get('custom').defaultEnabled, false);
    assert.strictEqual(games.gameOfId('custom-abc'), 'custom');

    // --- validation -------------------------------------------------------------
    for (const [bad, why] of [
      [{ set_name: 'Set' }, 'no name'], [{ name: 'Card' }, 'no set'], [{ name: '  ', set_name: 'Set' }, 'blank name'],
      [{ name: 'x'.repeat(201), set_name: 'Set' }, 'long name'], [{ name: 'C', set_name: 'x'.repeat(101) }, 'long set'],
      [{ name: 'C', set_name: 'S', number: 'x'.repeat(31) }, 'long number'], [{ name: { a: 1 }, set_name: 'S' }, 'object name'],
    ]) {
      assert.strictEqual((await call(ash, 'POST', '/api/custom-cards', bad)).status, 400, why);
    }
    assert.strictEqual((await call({ token: 'nobody' }, 'POST', '/api/custom-cards', { name: 'a', set_name: 'b' })).status, 401);

    // --- create, and the same card again -----------------------------------------
    const made = await call(ash, 'POST', '/api/custom-cards', {
      name: '  Kelon  Burst ', set_name: 'Altered: Beyond the Gates', number: '001', type: 'Spell', language: 'fr',
    });
    assert.strictEqual(made.status, 201, made.text);
    const card = made.body;
    assert.match(card.id, /^custom-[0-9a-f-]{36}$/);
    assert.deepStrictEqual(
      [card.name, card.set_name, card.number, card.rarity, card.supertype, card.types, card.language, card.game, card.existing],
      ['Kelon Burst', 'Altered: Beyond the Gates', '001', '', 'Spell', ['Spell'], 'French', 'custom', false]
    );
    assert.strictEqual(card.price_trend, null);
    const again = await call(misty, 'POST', '/api/custom-cards', { name: 'kelon burst', set_name: 'ALTERED: beyond the gates', number: '001' });
    assert.strictEqual(again.status, 200);
    assert.deepStrictEqual([again.body.id, again.body.existing], [card.id, true]);

    // A second card in the set keeps the first spelling; no number is fine.
    const second = (await call(misty, 'POST', '/api/custom-cards', { name: 'Sierra', set_name: 'altered: beyond the gates' })).body;
    assert.strictEqual(second.set_name, 'Altered: Beyond the Gates');
    assert.strictEqual(second.set_id, card.set_id);
    const setRow = () => db.get(`SELECT name, total, printed_total, game FROM sets WHERE id = ?`, [card.set_id]);
    assert.deepStrictEqual(await setRow(), { name: 'Altered: Beyond the Gates', total: 2, printed_total: 2, game: 'custom' });

    // Names that slug alike, and names with nothing to slug, stay apart.
    const ids = ['Set 1-A', 'Set 1A', '遊戯王', 'デジモン'].map(customApi.setIdFor);
    assert.strictEqual(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^custom-([a-z0-9]+-)?[0-9a-f]{8}$/);

    // --- search finds it, in any search language -----------------------------------
    for (const query of ['name=kelon', 'set=Beyond', `set=${card.set_id}&number=1`]) {
      const found = await call(misty, 'GET', `/api/search?game=custom&lang=en&${query}`);
      assert.strictEqual(found.status, 200, found.text);
      assert.ok(found.body.some(c => c.id === card.id), query);
    }
    assert.deepStrictEqual((await call(ash, 'GET', '/api/sets?game=custom')).body.map(s => s.name), ['Altered: Beyond the Gates']);
    assert.strictEqual((await call(ash, 'GET', '/api/custom-cards/sets')).body.length, 1);

    // --- adding a copy, and set completion -------------------------------------------
    const completion = () => call(ash, 'GET', `/api/set-completion?set=${card.set_id}&game=custom`);
    assert.strictEqual((await completion()).body.summary.cards.total, 2);
    const added = await call(ash, 'POST', '/api/collection', { card_id: card.id, game: 'custom', printing: 'Holofoil', language: 'French' });
    assert.ok(added.status < 300, added.text);
    // A card with no number is owned by being that card.
    await call(ash, 'POST', '/api/collection', { card_id: second.id, game: 'custom' });
    let view = (await completion()).body;
    assert.deepStrictEqual([view.summary.cards.owned, view.summary.cards.total], [2, 2]);
    // A card made now is on the set page now, not after the listing's three days.
    const third = (await call(ash, 'POST', '/api/custom-cards', { name: 'Ordis', set_name: card.set_name, number: '3' })).body;
    view = (await completion()).body;
    assert.deepStrictEqual([view.summary.cards.owned, view.summary.cards.total], [2, 3]);
    assert.strictEqual((await call(ash, 'POST', '/api/set-completion/remove', { card_id: second.id })).body.card_id, second.id);

    // --- editing and deleting: the creator or an admin ----------------------------------
    assert.strictEqual((await call(misty, 'GET', `/api/custom-cards/${card.id}`)).body.can_edit, false);
    assert.strictEqual((await call(ash, 'GET', `/api/custom-cards/${card.id}`)).body.can_edit, true);
    assert.strictEqual((await call(admin, 'GET', `/api/custom-cards/${card.id}`)).body.can_edit, true);
    assert.strictEqual((await call(misty, 'PUT', `/api/custom-cards/${card.id}`, { rarity: 'Rare' })).status, 403);
    assert.strictEqual((await call(misty, 'DELETE', `/api/custom-cards/${third.id}`)).status, 403);
    const edited = await call(ash, 'PUT', `/api/custom-cards/${card.id}`, { rarity: 'Rare' });
    assert.strictEqual(edited.status, 200, edited.text);
    assert.deepStrictEqual([edited.body.rarity, edited.body.name, edited.body.number], ['Rare', 'Kelon Burst', '001']);
    assert.strictEqual((await call(admin, 'PUT', `/api/custom-cards/${third.id}`, { name: 'Kelon Burst', number: '001' })).status, 409);
    // Moving a card to another set leaves both sets' totals right.
    const moved = (await call(admin, 'PUT', `/api/custom-cards/${third.id}`, { set_name: 'Trial Deck' })).body;
    assert.strictEqual((await setRow()).total, 2);
    assert.strictEqual((await db.get(`SELECT total FROM sets WHERE id = ?`, [moved.set_id])).total, 1);

    // --- delete is refused while something refers to it --------------------------------
    const refused = await call(ash, 'DELETE', `/api/custom-cards/${card.id}`);
    assert.strictEqual(refused.status, 409);
    assert.strictEqual(refused.body.code, 'card_in_use');
    assert.strictEqual((await call(admin, 'DELETE', `/api/custom-cards/${moved.id}`)).status, 200);
    assert.strictEqual(await db.get(`SELECT 1 FROM card_cache WHERE id = ?`, [moved.id]), undefined);
    assert.strictEqual(await db.get(`SELECT 1 FROM custom_cards WHERE card_id = ?`, [moved.id]), undefined);
    assert.strictEqual(await db.get(`SELECT 1 FROM sets WHERE id = ?`, [moved.set_id]), undefined);
    assert.strictEqual((await call(ash, 'DELETE', '/api/custom-cards/custom-nothing')).status, 404);

    // --- delete a whole set: what is in use or somebody else's stays ---------------------
    const make = async (user, name) => (await call(user, 'POST', '/api/custom-cards', { name, set_name: 'Bulk' })).body;
    const [loose, held, theirs] = [await make(ash, 'Loose'), await make(ash, 'Held'), await make(misty, 'Theirs')];
    await call(misty, 'POST', '/api/collection', { card_id: held.id, game: 'custom' });
    await call(ash, 'POST', `/api/card-art/${loose.id}`, { image: `data:image/png;base64,${(await require('sharp')({ create: { width: 20, height: 28, channels: 3, background: '#00c' } }).png().toBuffer()).toString('base64')}` });
    const dropSet = (user) => call(user, 'DELETE', `/api/custom-cards/sets/${loose.set_id}`);
    assert.deepStrictEqual((await dropSet(ash)).body, { deleted: 1, in_use: 1, not_yours: 1 });
    assert.strictEqual(require('../src/cardArt').resolve(loose.id), null);
    assert.strictEqual((await db.get(`SELECT total FROM sets WHERE id = ?`, [loose.set_id])).total, 2);
    assert.deepStrictEqual((await dropSet(admin)).body, { deleted: 1, in_use: 1, not_yours: 0 });
    assert.strictEqual(await db.get(`SELECT 1 FROM card_cache WHERE id = ?`, [theirs.id]), undefined);
    await db.run(`DELETE FROM collection WHERE card_id = ?`, [held.id]);
    assert.deepStrictEqual((await dropSet(ash)).body, { deleted: 1, in_use: 0, not_yours: 0 });
    assert.strictEqual(await db.get(`SELECT 1 FROM sets WHERE id = ?`, [loose.set_id]), undefined);
    assert.strictEqual((await dropSet(ash)).status, 404);

    // --- pictures: the creator's own custom card, or an admin ----------------------------
    const png = (await require('sharp')({ create: { width: 20, height: 28, channels: 3, background: '#c00' } }).png().toBuffer()).toString('base64');
    const image = { image: `data:image/png;base64,${png}` };
    assert.strictEqual((await call(misty, 'POST', `/api/card-art/${card.id}`, image)).status, 403);
    assert.strictEqual((await call({ token: 'nobody' }, 'POST', `/api/card-art/${card.id}`, image)).status, 401);
    assert.strictEqual((await call(ash, 'POST', `/api/card-art/${card.id}`, image)).status, 200);
    assert.strictEqual((await call(misty, 'DELETE', `/api/card-art/${card.id}`)).status, 403);
    assert.strictEqual((await call(ash, 'DELETE', `/api/card-art/${card.id}`)).status, 200);
    assert.strictEqual((await call(admin, 'POST', `/api/card-art/${card.id}`, image)).status, 200);
    // Every other card stays admin-only, whoever owns a copy.
    await db.run(`INSERT INTO card_cache (id, name, game) VALUES ('mtg-x', 'Bolt', 'mtg')`);
    await db.run(`INSERT INTO custom_cards (card_id, created_by) VALUES ('mtg-x', ?)`, [ash.id]);
    assert.strictEqual((await call(ash, 'POST', '/api/card-art/mtg-x', image)).status, 403);
    await db.run(`DELETE FROM custom_cards WHERE card_id = 'mtg-x'`);
    // Deleting a card takes its picture with it.
    const temp = (await call(ash, 'POST', '/api/custom-cards', { name: 'Temp', set_name: 'Temp' })).body;
    await call(ash, 'POST', `/api/card-art/${temp.id}`, image);
    await call(ash, 'DELETE', `/api/custom-cards/${temp.id}`);
    assert.strictEqual(require('../src/cardArt').resolve(temp.id), null);

    // --- export and import on the same instance, and on one without the card -----------------
    const mine = () => db.all(`SELECT card_id, printing, language, game FROM collection WHERE user_id = ? ORDER BY card_id`, [misty.id]);
    for (const format of ['json', 'csv']) {
      const file = await call(ash, 'GET', `/api/export?format=${format}`);
      assert.strictEqual(file.status, 200, file.text);
      await db.run(`DELETE FROM collection WHERE user_id = ?`, [misty.id]);
      const imported = await call(misty, 'POST', '/api/import', { format: format === 'csv' ? 'internal' : format, data: file.text });
      assert.strictEqual(imported.status, 200, imported.text);
      assert.deepStrictEqual(await mine(), [{ card_id: card.id, printing: 'Holofoil', language: 'French', game: 'custom' }], format);
    }
    const foreign = [{ card_id: 'custom-00000000-0000-0000-0000-000000000000', game: 'custom', name: 'Elsewhere', set_name: 'Altered: Beyond the Gates', number: '001' }];
    await db.run(`DELETE FROM collection WHERE user_id = ?`, [misty.id]);
    const unmatched = await call(misty, 'POST', '/api/import', { format: 'json', data: foreign });
    assert.ok(unmatched.status < 500, unmatched.text);
    assert.deepStrictEqual(await mine(), [], 'a custom card this instance does not have is not guessed at');

    // --- a full backup, restored onto an install that has never seen the cards -----------------
    const backup = (await call(ash, 'GET', '/api/backup')).body;
    assert.ok(backup.data.custom_cards.some(c => c.card_id === card.id && c.mine));
    assert.ok(backup.data.card_cache.some(c => c.id === card.id));
    // An admin restores it (only an admin's restore adds card data from a file).
    for (const table of ['collection', 'custom_cards']) await db.run(`DELETE FROM ${table}`);
    await db.run(`DELETE FROM card_cache WHERE game = 'custom'`);
    await db.run(`DELETE FROM sets WHERE game = 'custom'`);
    const restored = await call(admin, 'POST', '/api/backup/restore', { backup });
    assert.strictEqual(restored.status, 200, restored.text);
    assert.ok(await db.get(`SELECT 1 FROM card_cache WHERE id = ?`, [card.id]));
    assert.strictEqual((await setRow()).total, 1, 'the set comes back with what the backup held of it');
    assert.strictEqual((await db.get(`SELECT created_by FROM custom_cards WHERE card_id = ?`, [card.id])).created_by, admin.id);

    assert.deepStrictEqual(requests, [], `custom cards never reach the network (saw ${requests.join(', ')})`);
  } finally {
    server.close();
  }
}

const closeDb = () => new Promise(ok => db.dbConnection.close(() => ok()));
const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ } };

main()
  .then(async () => { await closeDb(); cleanup(); console.log('custom cards self-check passed'); process.exit(0); })
  .catch(async (err) => { console.error(err); await closeDb(); cleanup(); process.exit(1); });
