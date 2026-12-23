// Device mode: the backend running inside the phone app (src/embedded).
//
// Loads the real route modules the way the app bundle does — every bare module
// in src/embedded/aliases.js swapped for its device stand-in — and drives them
// through embedded.handle(), the same entry point the app's fetch shim calls.
// The one thing that differs from a phone is the SQLite underneath: the shim is
// handed a driver over node-sqlite3 here, where the app hands it the Capacitor
// plugin (frontend/src/utils/deviceSqlite.js, tested on its own). The loader is
// test/deviceHarness.js, shared with the other device-mode tests.
const assert = require('assert');
const { loadEmbedded } = require('./deviceHarness');

const { embedded, db, cleanup } = loadEmbedded('embedded');

let token;
async function call(method, url, { body, auth = true, raw } = {}) {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await embedded.handle({ method, url, headers, body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)) });
  const isJson = /json/.test(res.headers['content-type'] || '');
  return { ...res, json: isJson && res.body ? JSON.parse(res.body) : null };
}

function testRouterMatching() {
  const { compile } = require('../src/embedded/router');
  const route = compile('/locations/:id/compartments/:comp_id', true);
  const m = route.re.exec('/LOCATIONS/7/compartments/3/');
  assert.ok(m, 'routes match case-insensitively, with an optional trailing slash');
  assert.deepStrictEqual([route.keys, m.slice(1)], [['id', 'comp_id'], ['7', '3']]);
  assert.ok(compile('/:cardId.png', true).re.test('/abc.png'), 'a param may be followed by a literal suffix');
  assert.ok(!compile('/:cardId.png', true).re.test('/abc.jpg'));
  const mount = compile('/api', false);
  assert.ok(mount.re.test('/api/notes') && mount.re.test('/api'), 'a mount matches its own path and below');
  assert.ok(!mount.re.test('/apikeys'), 'a mount prefix stops at a segment boundary');

  const { parseQuery } = require('../src/embedded/dispatch');
  assert.deepStrictEqual(parseQuery('a=1&a=2&b=x+y&c=%2F'), { a: ['1', '2'], b: 'x y', c: '/' },
    'repeated keys become arrays and values decode the way qs decodes them');
}

async function testBootAndSession() {
  ({ token } = await embedded.start({ background: false }));
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.strictEqual((await embedded.start({ background: false })).token, token, 'start() is idempotent');

  const me = await call('GET', '/api/auth/me');
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.json.user.username, 'admin');
  assert.strictEqual(me.json.user.role, 'admin', 'the phone owner administers their own install');

  const anon = await call('GET', '/api/notes', { auth: false });
  assert.strictEqual(anon.status, 401, 'the auth gate is the server one, unchanged');

  // A second launch finds the owner and the session already there. The session
  // is stored as the token's hash, never the token.
  const owners = await db.all(`SELECT id FROM users`);
  assert.strictEqual(owners.length, 1);
  const sessions = await db.all(`SELECT token FROM sessions`);
  assert.deepStrictEqual(sessions.map(s => s.token), [require('../src/utils/authHelpers').hashSessionToken(token)]);
  // The gate hashes every bearer token, so the device's SHA-256 (the crypto shim;
  // WebCrypto's digest is async) must be the same function as Node's.
  const shim = require('../src/embedded/shims/crypto');
  for (const input of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000), token]) {
    assert.strictEqual(shim.createHash('sha256').update(input).digest('hex'),
      require('crypto').createHash('sha256').update(input).digest('hex'), `sha256 of ${input.length} chars`);
  }
}

async function testStarterStorage() {
  const res = await call('GET', '/api/locations');
  assert.strictEqual(res.status, 200);
  const names = res.json.map(l => l.name).sort();
  assert.deepStrictEqual(names, ['Bulk Storage Box 1', 'Main Binder'], 'a new device gets the server\'s starter binder and box');

  const binder = res.json.find(l => l.name === 'Main Binder');
  const one = await call('GET', `/api/locations/${binder.id}`);
  assert.strictEqual(one.status, 200);
  assert.strictEqual(one.json.name, 'Main Binder', ':id params route through');

  // withTransaction through the shim: BEGIN, inserts, renumbering, COMMIT.
  const before = (await db.get(`SELECT COUNT(*) n FROM compartments WHERE location_id = ?`, [binder.id])).n;
  const added = await call('POST', `/api/locations/${binder.id}/compartments`, { body: {} });
  assert.strictEqual(added.status, 201);
  const after = (await db.get(`SELECT COUNT(*) n FROM compartments WHERE location_id = ?`, [binder.id])).n;
  assert.strictEqual(after, before + 1);
}

async function testTransactionRollsBack() {
  await assert.rejects(db.withTransaction(async () => {
    await db.run(`INSERT INTO notes (user_id, title) VALUES (1, 'never committed')`);
    throw new Error('boom');
  }), /boom/);
  const row = await db.get(`SELECT COUNT(*) n FROM notes WHERE title = 'never committed'`);
  assert.strictEqual(row.n, 0, 'a throw inside withTransaction rolls back');
}

async function testNotesRoundTrip() {
  const created = await call('POST', '/api/notes', { body: { title: 'Trade binder', body: 'Bring the Charizard' } });
  assert.strictEqual(created.status, 201);
  const id = created.json.note.id;
  assert.ok(id > 0, 'lastID comes back through the shim');

  const list = await call('GET', '/api/notes');
  assert.ok(list.json.notes.some(n => n.id === id));

  const updated = await call('PUT', `/api/notes/${id}`, { body: { title: 'Trade binder', body: 'Bring both', pinned: true } });
  assert.strictEqual(updated.status, 200);
  assert.strictEqual((await db.get(`SELECT pinned FROM notes WHERE id = ?`, [id])).pinned, 1, 'a boolean binds as 1, as node-sqlite3 binds it');

  assert.strictEqual((await call('DELETE', `/api/notes/${id}`)).status, 200);
  assert.strictEqual((await call('DELETE', `/api/notes/${id}`)).status, 404, 'changes === 0 still reads as not found');

  const malformed = await call('POST', '/api/notes', { raw: '{not json' });
  assert.strictEqual(malformed.status, 400);
}

async function testCollectionAndExport() {
  await db.run(
    `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language, price_trend)
     VALUES ('mtg-embedded-1', 'Llanowar Elves', 'mtg-m19', 'Core Set 2019', '314', 'mtg', 'English', 0.25)`
  );
  const added = await call('POST', '/api/collection', { body: { card_id: 'mtg-embedded-1', game: 'mtg' } });
  assert.strictEqual(added.status, 200, JSON.stringify(added.json));
  assert.ok(added.json.id > 0);

  const list = await call('GET', '/api/collection?game=mtg');
  assert.strictEqual(list.status, 200);
  assert.ok(list.body.includes('Llanowar Elves'));

  const csv = await call('GET', '/api/export?format=csv');
  assert.strictEqual(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.ok(csv.body.includes('Llanowar Elves'), 'export reads the device collection');
}

// A full backup restores the account as it was: storage, placement, decks, notes,
// and the card data behind them, with every reference renumbered consistently.
async function testBackupRoundTrip() {
  const binder = (await call('GET', '/api/locations')).json.find(l => l.name === 'Main Binder');
  const comp = await db.get(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx LIMIT 1`, [binder.id]);
  await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = 1000 WHERE card_id = 'mtg-embedded-1'`, [binder.id, comp.id]);
  await db.run(`INSERT INTO compartment_assignments (compartment_id, filter_value) VALUES (?, 'mtg-m19')`, [comp.id]);
  const deck = await call('POST', '/api/decks', { body: { name: 'Elves', game: 'mtg' } });
  assert.ok([200, 201].includes(deck.status), JSON.stringify(deck.json));
  const deckId = (await db.get(`SELECT id FROM decks WHERE name = 'Elves'`)).id;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'mtg-embedded-1', 4)`, [deckId]);
  await call('POST', '/api/notes', { body: { title: 'Keep', body: 'this note' } });
  // A sealed box, one unit opened, the copy filed as coming out of it. The box
  // follows a recipe: one guaranteed copy of the card.
  const recipe = await db.run(`INSERT INTO sealed_templates (user_id, product_name) VALUES (1, 'Booster Box')`);
  await db.run(`INSERT INTO sealed_template_components (template_id, component_type, quantity, card_id) VALUES (?, 'card', 1, 'mtg-embedded-1')`, [recipe.lastID]);
  const purchase = await db.run(`INSERT INTO sealed_purchases (user_id, product_name, quantity, template_id) VALUES (1, 'Booster Box', 1, ?)`, [recipe.lastID]);
  const unit = await db.run(`INSERT INTO sealed_units (purchase_id, opened_at) VALUES (?, CURRENT_TIMESTAMP)`, [purchase.lastID]);
  await db.run(`UPDATE collection SET sealed_unit_id = ? WHERE card_id = 'mtg-embedded-1'`, [unit.lastID]);
  // The deck's missing-cards list, with one wanted card.
  const wish = await db.run(`INSERT INTO card_lists (user_id, name, kind, deck_id) VALUES (1, 'Elves wants', 'missing', ?)`, [deckId]);
  await db.run(`INSERT INTO card_list_items (list_id, card_id, quantity_wanted) VALUES (?, 'mtg-embedded-1', 2)`, [wish.lastID]);
  const lists = await call('GET', '/api/lists');
  assert.strictEqual(lists.status, 200, 'lists are mounted on the device');

  const backup = await call('GET', '/api/backup');
  assert.strictEqual(backup.status, 200);
  assert.strictEqual(backup.json.format, 'bindarr-backup');
  assert.ok(backup.json.data.card_cache.some(c => c.id === 'mtg-embedded-1'), 'the cards a backup names travel with it');

  // Change everything, including dropping the card data, as on a fresh install.
  await call('POST', '/api/notes', { body: { title: 'Throwaway' } });
  await db.run(`DELETE FROM deck_cards`);
  await db.run(`DELETE FROM decks`);
  await db.run(`DELETE FROM collection`);
  await db.run(`DELETE FROM sealed_purchases`);
  await db.run(`DELETE FROM sealed_templates`);
  await db.run(`DELETE FROM card_lists`);
  await db.run(`DELETE FROM price_history`);
  await db.run(`DELETE FROM card_cache WHERE id = 'mtg-embedded-1'`);

  const restored = await call('POST', '/api/backup/restore', { body: { backup: backup.json } });
  assert.strictEqual(restored.status, 200, JSON.stringify(restored.json));
  assert.deepStrictEqual([restored.json.cards, restored.json.skipped, restored.json.decks], [1, 0, 1]);

  const copy = await db.get(
    `SELECT c.position, l.name AS loc, cp.idx FROM collection c
       JOIN locations l ON l.id = c.location_id JOIN compartments cp ON cp.id = c.compartment_id
      WHERE c.card_id = 'mtg-embedded-1'`
  );
  assert.deepStrictEqual(copy, { position: 1000, loc: 'Main Binder', idx: 1 }, 'the copy is back in the same pocket');
  const rule = await db.get(
    `SELECT a.filter_value FROM compartment_assignments a JOIN compartments cp ON cp.id = a.compartment_id
       JOIN locations l ON l.id = cp.location_id WHERE l.name = 'Main Binder'`
  );
  assert.strictEqual(rule.filter_value, 'mtg-m19', 'filing rules follow their renumbered pages');
  const dc = await db.get(`SELECT d.name, dc.quantity FROM deck_cards dc JOIN decks d ON d.id = dc.deck_id`);
  assert.deepStrictEqual(dc, { name: 'Elves', quantity: 4 });
  const opened = await db.get(
    `SELECT p.product_name FROM collection c JOIN sealed_units u ON u.id = c.sealed_unit_id
       JOIN sealed_purchases p ON p.id = u.purchase_id WHERE c.card_id = 'mtg-embedded-1'`
  );
  assert.strictEqual(opened && opened.product_name, 'Booster Box', 'sealed product and the copy opened from it come back linked');
  const followed = await db.get(
    `SELECT t.product_name, t.user_id, c.card_id, c.quantity FROM sealed_purchases p
       JOIN sealed_templates t ON t.id = p.template_id JOIN sealed_template_components c ON c.template_id = t.id
      WHERE p.product_name = 'Booster Box'`
  );
  assert.deepStrictEqual(followed, { product_name: 'Booster Box', user_id: 1, card_id: 'mtg-embedded-1', quantity: 1 },
    'a recipe the phone no longer has comes back, components and all, with the purchase following it');
  const wanted = await db.get(
    `SELECT l.name, d.name AS deck, i.quantity_wanted FROM card_list_items i JOIN card_lists l ON l.id = i.list_id
       JOIN decks d ON d.id = l.deck_id WHERE i.card_id = 'mtg-embedded-1'`
  );
  assert.deepStrictEqual(wanted, { name: 'Elves wants', deck: 'Elves', quantity_wanted: 2 }, 'lists come back tied to their renumbered deck');
  const titles = (await db.all(`SELECT title FROM notes ORDER BY title`)).map(n => n.title);
  assert.ok(titles.includes('Keep') && !titles.includes('Throwaway'), 'restore replaces, it does not merge');

  const bad = await call('POST', '/api/backup/restore', { body: { backup: { format: 'something-else' } } });
  assert.strictEqual(bad.status, 400);
}

async function testServerOnlyRoutes() {
  // Every server-only route answers 501, not 404: the UI can tell "needs a
  // server" from a mistake (routes/mounts.js, held to server.js by apimounts.test.js).
  const serverOnly = [
    ['GET', '/api/admin/users'], ['GET', '/api/shared/abc123'], ['GET', '/api/card-art/index'],
    ['GET', '/api/health'], ['GET', '/api/notifications'], ['POST', '/api/notifications/channels'],
    ['POST', '/api/binder-art'], ['GET', '/api/binder-art/7/image'], ['GET', '/api/locations/1/binder-art'],
    ['PUT', '/api/compartments/1/binder-art'],
  ];
  for (const [method, url] of serverOnly) {
    const res = await call(method, url, method === 'GET' ? {} : { body: {} });
    assert.strictEqual(res.status, 501, `${method} ${url} is not on the device`);
    assert.strictEqual(res.json.deviceMode, true);
  }
  const missing = await call('GET', '/api/no-such-route');
  assert.strictEqual(missing.status, 404);
  assert.ok(missing.json.error);

  // The scan pipeline is bundled but has no models or catalog: the documented
  // 503 notBuilt, never a guessed match.
  const scan = await call('POST', '/api/scan-match', { body: { game: 'mtg', image: `data:image/jpeg;base64,${'A'.repeat(400)}` } });
  assert.strictEqual(scan.status, 503);
  assert.strictEqual(scan.json.notBuilt, true);
  assert.strictEqual(scan.json.deviceMode, true, 'answered before the route reaches for Buffer');
  assert.deepStrictEqual(scan.json.candidates, []);
  // The route's own check agrees: the fs stand-in reports no models.
  assert.strictEqual(require('../src/cvScan').isBuilt('mtg'), false);

  const loaded = Object.keys(require.cache).map(f => f.replace(/\\/g, '/'));
  for (const pkg of ['sharp', 'onnxruntime-node', 'express', 'express-rate-limit']) {
    assert.ok(!loaded.some(f => f.includes(`/node_modules/${pkg}/`)), `${pkg} must not load in device mode`);
  }
}

// Scanning on the device: the app supplies a catalog through setScanSource and
// sends milo's embedding instead of a photo; the route resolves the hit as usual.
async function testDeviceScan() {
  const unit = (k) => Array.from({ length: 128 }, (_, d) => (d === k ? 1 : 0));
  const ids = ['scan-a', 'scan-b', 'scan-c'];
  for (const [i, id] of ids.entries()) {
    await db.run(
      `INSERT INTO card_cache (id, name, set_id, number, game, language, image_url, last_updated)
       VALUES (?, ?, 'mtg-tst', ?, 'mtg', 'English', 'https://example.test/a.jpg', CURRENT_TIMESTAMP)`,
      [`mtg-${id}`, `Scan Card ${i}`, String(i + 1)]
    );
  }
  const body = { game: 'mtg', embedding: unit(1), thumb: 'data:image/jpeg;base64,AAAA' };

  const before = await call('POST', '/api/scan-match', { body });
  assert.strictEqual(before.status, 503, 'no scan data on the device yet');
  assert.strictEqual(before.json.notBuilt, true);

  let loads = 0;
  embedded.setScanSource({
    hasModels: () => true,
    hasCatalog: (game) => game === 'mtg',
    loadCatalog: async () => {
      loads++;
      return { cat: Float32Array.from(ids.flatMap((_, i) => unit(i))), ids, n: ids.length, dim: 128 };
    },
  });
  const res = await call('POST', '/api/scan-match', { body });
  assert.strictEqual(res.status, 200, JSON.stringify(res.json));
  assert.strictEqual(res.json.candidates[0].cardId, 'mtg-scan-b', 'the embedding finds its own card');
  assert.strictEqual(res.json.candidates[0].card.name, 'Scan Card 1', 'and the route names it from card_cache');
  assert.strictEqual(res.json.crop, body.thumb, 'the thumbnail the app sent comes back as the crop');
  assert.strictEqual(res.json.notInCatalog, false);
  await call('POST', '/api/scan-match', { body });
  assert.strictEqual(loads, 1, 'a catalog is loaded once, not per scan');

  const sets = await call('GET', '/api/scan-sets?game=mtg');
  assert.deepStrictEqual(sets.json.builtLangs, ['English'], 'the scanner offers the downloaded catalog');
  // A game with nothing downloaded asks for the download, by name (which games
  // have a catalog at all is the release's list, shown by the app).
  const riftbound = await call('POST', '/api/scan-match', { body: { ...body, game: 'riftbound' } });
  assert.strictEqual(riftbound.status, 503);
  assert.match(riftbound.json.error, /Download the Riftbound scan data/);
  const lorcana = await call('POST', '/api/scan-match', { body: { ...body, game: 'lorcana' } });
  assert.strictEqual(lorcana.status, 503);
  assert.match(lorcana.json.error, /Download the Disney Lorcana scan data/);

  // The data is on the phone but milo would not run (frontend/src/device/runtime.js
  // sends embedError): that is not "download the scan data" (MOB-04).
  const { embedding, ...photoless } = body;
  assert.ok(embedding);
  const failed = await call('POST', '/api/scan-match', { body: { ...photoless, embedError: 'no WebAssembly SIMD' } });
  assert.strictEqual(failed.status, 503);
  assert.strictEqual(failed.json.scanFailed, true);
  assert.ok(!failed.json.notBuilt, 'a failed embedding is not reported as missing scan data');
  assert.match(failed.json.error, /SIMD/);
  // With no catalog for the game, downloading it IS the fix, failure or not.
  const notBuilt = await call('POST', '/api/scan-match', { body: { ...photoless, game: 'pokemon', embedError: 'x' } });
  assert.strictEqual(notBuilt.json.notBuilt, true);
}

// Deleting moves a copy to the trash on the phone as on a server, so the trash
// routes have to be there too: Undo, the Trash dialog and "Empty trash" (MOB-01).
async function testTrashOnDevice() {
  const added = await call('POST', '/api/collection', { body: { card_id: 'mtg-embedded-1', game: 'mtg' } });
  assert.strictEqual(added.status, 200, JSON.stringify(added.json));
  const id = added.json.id;

  const deleted = await call('DELETE', `/api/collection/${id}`);
  assert.strictEqual(deleted.status, 200, JSON.stringify(deleted.json));
  const batch = deleted.json.trash_batch;
  assert.ok(batch, 'a delete names its trash batch');

  const listed = await call('GET', '/api/collection/trash');
  assert.strictEqual(listed.status, 200, 'the Trash dialog loads');
  assert.deepStrictEqual(listed.json.batches.map(b => [b.batch_id, b.count]), [[batch, 1]]);

  const restored = await call('POST', `/api/collection/trash/${batch}/restore`);
  assert.strictEqual(restored.status, 200, `Undo restores: ${JSON.stringify(restored.json)}`);
  assert.strictEqual(restored.json.restored, 1);
  assert.ok(await db.get(`SELECT id FROM collection WHERE id = ?`, [id]), 'the copy is back under its own id');

  // "Empty trash" reaches the trash, not the delete-one-copy route behind it.
  await call('DELETE', `/api/collection/${id}`);
  const emptied = await call('DELETE', '/api/collection/trash');
  assert.strictEqual(emptied.status, 200, JSON.stringify(emptied.json));
  assert.strictEqual(emptied.json.removed, 1 + listed.json.items.length);
  assert.strictEqual((await call('GET', '/api/collection/trash')).json.batches.length, 0);
}

// A request as the phone's WebView makes it: with no Node Buffer anywhere on its
// path (riftboundnobuffer.test.js hides it the same way).
async function onPhone(method, url, options) {
  const saved = global.Buffer;
  global.Buffer = undefined;
  try {
    return await call(method, url, options);
  } finally {
    global.Buffer = saved;
  }
}

// Trades and gifts between accounts need the other account's server, so the phone
// answers 501 for them; deals recorded with people outside Bindarr are the
// account's own record and work on the phone, backup included (routes/mounts.js).
async function testTransfersOnDevice() {
  const serverOnly = [
    ['GET', '/api/transfers'], ['POST', '/api/transfers'],
    ['GET', '/api/transfers/users'], ['POST', '/api/transfers/users'],
    ['GET', '/api/transfers/history'], ['POST', '/api/transfers/history'],
    ['PUT', '/api/transfers/1/accept'], ['GET', '/api/transfers/marked/1'],
  ];
  for (const [method, url] of serverOnly) {
    const res = await call(method, url, method === 'GET' ? {} : { body: {} });
    assert.strictEqual(res.status, 501, `${method} ${url} needs a server`);
    assert.strictEqual(res.json.deviceMode, true);
  }
  const none = await onPhone('GET', '/api/transfers/external');
  assert.strictEqual(none.status, 200, JSON.stringify(none.json));
  assert.deepStrictEqual(none.json.transactions, []);

  // A trade with someone outside Bindarr, recorded end to end: one copy out, one in.
  await db.run(
    `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language) VALUES
       ('mtg-deal-given', 'Giant Growth', 'mtg-m19', 'Core Set 2019', '1', 'mtg', 'English'),
       ('mtg-deal-received', 'Shock', 'mtg-m19', 'Core Set 2019', '2', 'mtg', 'English')`
  );
  const given = await call('POST', '/api/collection', { body: { card_id: 'mtg-deal-given', game: 'mtg' } });
  assert.strictEqual(given.status, 200, JSON.stringify(given.json));
  const contact = await onPhone('POST', '/api/transfers/external/contacts', { body: { name: 'Sam' } });
  assert.strictEqual(contact.status, 201, JSON.stringify(contact.json));
  const deal = await onPhone('POST', '/api/transfers/external', {
    body: {
      contact_id: contact.json.contact.id,
      transaction_type: 'trade',
      given_items: [{ type: 'card', id: given.json.id }],
      received_items: [{ type: 'card', card_id: 'mtg-deal-received', game: 'mtg' }],
    },
  });
  assert.strictEqual(deal.status, 201, JSON.stringify(deal.json));
  const recorded = await onPhone('GET', '/api/transfers/external');
  assert.deepStrictEqual(recorded.json.transactions.map(t => [t.contact_name, t.transaction_type, t.items.map(i => i.direction).sort()]),
    [['Sam', 'trade', ['given', 'received']]]);
  assert.strictEqual(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [given.json.id]), undefined, 'the copy given away left the collection');
  const received = await db.get(`SELECT id FROM collection WHERE card_id = 'mtg-deal-received'`);
  assert.ok(received, 'the copy received is in it');
  const item = await db.get(`SELECT id FROM external_transaction_items WHERE direction = 'received' AND source_collection_id = ?`, [received.id]);
  // The copy names the deal item that brought it in.
  await db.run(`UPDATE collection SET acquired_via_external_item_id = ? WHERE id = ?`, [item.id, received.id]);

  // The phone's full backup carries the deal and restores it renumbered, linked to
  // the restored copy. The same file as made on a server, where that copy came in
  // a trade between accounts: the phone has no record of the trade, and the copy
  // comes back without the link instead of failing the restore on it.
  const backup = await onPhone('GET', '/api/backup');
  assert.strictEqual(backup.status, 200);
  assert.deepStrictEqual(backup.json.data.external_contacts.map(c => c.name), ['Sam']);
  assert.strictEqual(backup.json.data.external_transaction_items.length, 2);
  const file = JSON.parse(JSON.stringify(backup.json));
  Object.assign(file.data.collection.find(c => c.card_id === 'mtg-deal-received'),
    { acquired_via_transfer_item_id: 4242, acquired_via_historical_trade_item_id: 4343 });
  const restored = await onPhone('POST', '/api/backup/restore', { body: { backup: file } });
  assert.strictEqual(restored.status, 200, JSON.stringify(restored.json));
  assert.strictEqual(restored.json.external_deals, 1);
  const copy = await db.get(`SELECT * FROM collection WHERE card_id = 'mtg-deal-received'`);
  assert.deepStrictEqual([copy.acquired_via_transfer_item_id, copy.acquired_via_historical_trade_item_id], [null, null]);
  const back = await db.get(
    `SELECT i.id, i.source_collection_id, t.contact_name_snapshot, c.name FROM external_transaction_items i
       JOIN external_transactions t ON t.id = i.transaction_id LEFT JOIN external_contacts c ON c.id = t.contact_id
      WHERE i.direction = 'received'`
  );
  assert.notStrictEqual(back.id, item.id, 'renumbered');
  assert.strictEqual(copy.acquired_via_external_item_id, back.id, 'the copy names the restored deal item');
  assert.strictEqual(back.source_collection_id, copy.id, 'and the item names the restored copy');
  assert.deepStrictEqual([back.contact_name_snapshot, back.name], ['Sam', 'Sam']);
  const after = await onPhone('GET', '/api/transfers/external');
  assert.deepStrictEqual(after.json.transactions.map(t => [t.contact_name, t.items.length]), [['Sam', 2]]);
}

// The trash names each batch with a UUID, and WebCrypto's randomUUID only arrived
// in iOS 15.4; the app supports 15.0 (MOB-16).
function testRandomUuidWithoutWebCrypto() {
  const shim = require('../src/embedded/shims/crypto');
  const native = shim.randomUUID();
  const webCrypto = globalThis.crypto;
  webCrypto.randomUUID = undefined;   // an own property shadowing the method
  try {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const id = shim.randomUUID();
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, id);
      seen.add(id);
    }
    assert.strictEqual(seen.size, 200);
  } finally {
    delete webCrypto.randomUUID;
  }
  assert.match(native, /^[0-9a-f-]{36}$/);
  assert.strictEqual(typeof globalThis.crypto.randomUUID, 'function', 'the real one is back');
}

// notify.emit queues with setImmediate, which a WebView lacks (MOB-05).
async function testGlobalsForAWebView() {
  const { installGlobals } = require('../src/embedded/globals');
  const view = {};
  installGlobals(view);
  assert.deepStrictEqual(view.process, { env: {} });
  const ran = await new Promise((resolve) => view.setImmediate((a, b) => resolve([a, b]), 1, 2));
  assert.deepStrictEqual(ran, [1, 2], 'setImmediate runs its callback with its arguments');
  const cancelled = view.setImmediate(() => assert.fail('cleared'));
  view.clearImmediate(cancelled);
  await new Promise(resolve => setTimeout(resolve, 10));
  // Where there is one already (Node here), it is left alone.
  const node = { setImmediate, process };
  installGlobals(node);
  assert.strictEqual(node.setImmediate, setImmediate);
  assert.strictEqual(node.process, process);
}

// A phone's catalog from Bindarr's release is keyed by card ids (`local: true`
// from the device source), so its matches resolve like a server's local build.
// The Riftbound sets RiftCodex lacks (riftboundTcgplayer.js) are written on the
// phone too: from the TCGCSV cache it keeps, with no Buffer and no request.
async function testRiftboundFallbackOnDevice() {
  const rc = require('../src/riftcodexApi');
  await rc.cacheCards(rc.normalizeCatalogue(require('./fixtures/riftbound/cards.json')));
  const fix = require('./fixtures/riftbound/tcgplayer-89.json');
  const version = '2026-11-16T20:05:50+0000';
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = ? WHERE id = 1`, [version]);
  const put = (p, rows) => db.run(
    `INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`, [p, version, JSON.stringify(rows)]
  );
  await put('/tcgplayer/89/groups', fix.groups);
  for (const g of fix.groups) {
    await put(`/tcgplayer/89/${g.groupId}/products`, fix.products[g.groupId] || []);
    await put(`/tcgplayer/89/${g.groupId}/prices`, fix.prices[g.groupId] || []);
  }
  const sets = await onPhone('GET', '/api/sets?game=riftbound');
  assert.strictEqual(sets.status, 200, JSON.stringify(sets.json));
  assert.ok(sets.json.some(s => s.id === 'riftbound-rad' && s.name === 'Radiance'), JSON.stringify(sets.json.map(s => s.id)));
  const found = await onPhone('GET', '/api/search?game=riftbound&set=RAD');
  assert.strictEqual(found.status, 200, JSON.stringify(found.json));
  assert.strictEqual(found.json.length, 8);
  const signature = await onPhone('GET', `/api/cards/${encodeURIComponent('riftbound-rad-179.2a-167')}/printing?lang=en`);
  assert.strictEqual(signature.status, 200, JSON.stringify(signature.json));
  assert.strictEqual(signature.json.tcgplayer_product_id, 724641);
}

async function testDeviceReleaseCatalog() {
  const cvScan = require('../src/cvScan');
  const dim = 4;
  cvScan.setSource({
    hasModels: () => true,
    hasCatalog: (game) => game === 'lorcana',
    loadCatalog: async () => ({ cat: Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0]), ids: ['lorcana-a', 'lorcana-b'], n: 2, dim, local: true }),
  });
  const c = await cvScan.load('lorcana');
  assert.strictEqual(c.local, true, 'a release catalog is keyed by card ids');
  assert.deepStrictEqual(c.ids, ['lorcana-a', 'lorcana-b']);
  cvScan.setSource({
    hasModels: () => true,
    hasCatalog: () => true,
    loadCatalog: async () => ({ cat: new Float32Array(dim), ids: ['123'], n: 1, dim }),
  });
  assert.strictEqual((await cvScan.load('pokemon')).local, false, 'a snapshot without the flag keeps provider ids');
  cvScan.setSource(null);
  // What the app downloads release catalogs with, handed over by the bundle.
  const rel = embedded.scanAssets.release;
  assert.match(rel.base, /\/releases\/download\/scan-catalogs$/);
  assert.strictEqual(typeof rel.segments.decodeSegment, 'function');
  assert.strictEqual(rel.model, 'milo1');
}

async function main() {
  try {
    testRouterMatching();
    await testBootAndSession();
    await testStarterStorage();
    await testTransactionRollsBack();
    await testNotesRoundTrip();
    await testCollectionAndExport();
    await testBackupRoundTrip();
    await testServerOnlyRoutes();
    await testDeviceScan();
    await testDeviceReleaseCatalog();
    await testTrashOnDevice();
    await testTransfersOnDevice();
    await testRiftboundFallbackOnDevice();
    testRandomUuidWithoutWebCrypto();
    await testGlobalsForAWebView();
  } finally {
    await cleanup();
  }
}

main()
  .then(() => console.log('Embedded (device mode) backend self-check passed'))
  .catch(error => { console.error(error); process.exitCode = 1; });
