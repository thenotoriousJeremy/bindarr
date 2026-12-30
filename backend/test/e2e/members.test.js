// Helping with somebody else's collection (src/members), over HTTP.
//
// Alice owns the cards, Robin helps, Sam has nothing to do with it. What Robin does in
// Alice's collection lands in hers under Robin's name, her account stays hers, nothing
// Robin does is gone for good, and it all ends the moment she takes Robin out.
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
process.env.BINDARR_DISABLE_FX_SYNC = '1';
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('members');
const db = require('../../src/db');

// None of these may reach the helper, on any page.
const SECRET = { note: 'alice-secret', contact: 'Casey Contact', key: 'alice-key', channel: 'alice-phone' };

let srv, alice, robin, sam, admin;
let there; // Robin's session in Alice's collection
const ids = {};
const req = (...args) => srv.request(...args);
const bearer = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

async function ok(promise, label) {
  const res = await promise;
  assert.ok(res.status >= 200 && res.status < 300, `${label}: ${res.status} ${res.text.slice(0, 300)}`);
  return res.json;
}
async function refused(promise, status, code, label) {
  const res = await promise;
  assert.strictEqual(res.status, status, `${label}: ${res.status} ${res.text.slice(0, 200)}`);
  if (code) assert.strictEqual(res.json?.code, code, label);
}
async function goTo(as, ownerId) {
  const { token } = await ok(req('POST', '/api/members/switch', { as, body: { owner_id: ownerId } }), 'switch');
  return bearer(token);
}
const cardsOf = async (as) => (await ok(req('GET', '/api/collection', { as }), 'cards')).map(row => row.entry_id).sort((a, b) => a - b);

async function testCase(id, title, fn) {
  try {
    await fn();
    console.log(`PASS: ${id} - ${title}`);
  } catch (err) {
    console.error(`FAIL: ${id} - ${title}: ${err.message}\n${srv ? srv.tail(15) : ''}`);
    throw err;
  }
}

async function run() {
  await harness.prepare(db);
  admin = await harness.admin(db);
  alice = await harness.member(db, 'alice');
  robin = await harness.member(db, 'robin');
  sam = await harness.member(db, 'sam');
  for (const [id, name] of [['mem-1', 'Oakling'], ['mem-2', 'Pondfin'], ['mem-3', 'Cinderpup']]) {
    await db.run(
      `INSERT INTO card_cache (id, name, game, language, set_id, set_name, number, price_trend, last_updated)
       VALUES (?, ?, 'pokemon', 'English', 'mem', 'Member Set', ?, 5, datetime('now'))`, [id, name, id.slice(-1)]
    );
  }
  // A card and a sealed box she got from somebody outside, whose name is hers to know.
  const contact = (await db.run(`INSERT INTO external_contacts (user_id, name) VALUES (?, ?)`, [alice.id, SECRET.contact])).lastID;
  const deal = (await db.run(
    `INSERT INTO external_transactions (user_id, contact_id, contact_name_snapshot, transaction_type, completed_at) VALUES (?, ?, ?, 'trade', datetime('now'))`,
    [alice.id, contact, SECRET.contact]
  )).lastID;
  const received = async (type, column, id) => (await db.run(
    `INSERT INTO external_transaction_items (transaction_id, direction, item_type, ${column}, item_snapshot) VALUES (?, 'received', ?, ?, '{}')`, [deal, type, id]
  )).lastID;
  ids.dealt = (await db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, language, game, list_type) VALUES ('mem-2', ?, 1, 'Near Mint', 'English', 'pokemon', 'collection')`, [alice.id])).lastID;
  await db.run(`UPDATE collection SET acquired_via_external_item_id = ? WHERE id = ?`, [await received('card', 'source_collection_id', ids.dealt), ids.dealt]);
  ids.box = (await db.run(`INSERT INTO sealed_purchases (user_id, product_name, game, quantity) VALUES (?, 'Dealt box', 'pokemon', 1)`, [alice.id])).lastID;
  ids.unit = (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [ids.box])).lastID;
  await received('sealed', 'source_sealed_unit_id', ids.unit);
  srv = await harness.startServer(tmp);
  ids.card = (await ok(req('POST', '/api/collection', { as: alice, body: { card_id: 'mem-1' } }), 'alice adds')).id;
  ids.own = (await ok(req('POST', '/api/collection', { as: robin, body: { card_id: 'mem-2' } }), 'robin adds')).id;
  ids.note = (await ok(req('POST', '/api/notes', { as: alice, body: { title: 'Private', body: SECRET.note } }), 'note')).note.id;
  await ok(req('PUT', '/api/auth/settings', { as: alice, body: { share_enabled: true, tcg_api_key: SECRET.key } }), 'settings');
  await ok(req('POST', '/api/notifications/channels', { as: alice, body: { type: 'webhook', url: 'http://127.0.0.1:9/x', name: SECRET.channel } }), 'channel');
  ids.tag = (await ok(req('POST', '/api/tags', { as: alice, body: { name: 'Mine' } }), 'tag')).tag.id;

  await testCase('MEM-1', 'letting somebody in takes their name', async () => {
    const add = (username, as = alice) => req('POST', '/api/members', { as, body: { username } });
    await refused(add('nobody'), 404, 'user_not_found', 'unknown');
    await refused(add('rob'), 404, 'user_not_found', 'part of a name');
    await refused(add('rob%'), 404, 'user_not_found', 'a pattern');
    await refused(add('alice'), 400, 'member_self', 'oneself');
    await refused(add(''), 400, 'username_required', 'empty');
    await refused(add({ $ne: 1 }), 400, 'username_required', 'not a name');
    await refused(req('POST', '/api/members/switch', { as: robin, body: { owner_id: alice.id } }), 403, 'collection_gone', 'before');
    const list = await ok(add('robin'), 'add');
    assert.deepStrictEqual(list.members.map(m => m.username), ['robin']);
    assert.strictEqual((await ok(add('Robin'), 'add again')).members.length, 1);
    assert.deepStrictEqual((await ok(req('GET', '/api/members', { as: robin }), 'list')).helping, [{ id: alice.id, username: 'alice' }]);
    assert.deepStrictEqual(await ok(req('GET', '/api/members', { as: sam }), 'sam'), { members: [], helping: [] });
  });

  await testCase('MEM-1b', 'several are picked from a list, all or nobody', async () => {
    const mail = await harness.member(db, 'pat@example.com');
    const choices = async (as) => (await ok(req('GET', '/api/members/choices', { as }), 'choices')).users;
    const add = (body) => req('POST', '/api/members', { as: sam, body });
    const members = async () => (await ok(req('GET', '/api/members', { as: sam }), 'list')).members.map(m => m.username);
    assert.deepStrictEqual((await choices(alice)).map(u => u.username), ['admin', 'sam'], 'not herself, who is in, or an email address');
    assert.deepStrictEqual(Object.keys((await choices(alice))[0]), ['id', 'username']);
    await refused(req('GET', '/api/members/choices'), 401, null, 'not logged in');
    await refused(add({ ids: [alice.id, 99999] }), 404, 'user_not_found', 'one unknown');
    await refused(add({ ids: [alice.id, sam.id] }), 404, 'user_not_found', 'oneself');
    await refused(add({ ids: [alice.id, mail.id] }), 404, 'user_not_found', 'an email address, by number');
    await refused(add({ ids: [alice.id], username: 'nobody' }), 404, 'user_not_found', 'one mistyped');
    await refused(add({ ids: [] }), 400, 'username_required', 'nobody');
    for (const ids of ['1', { 0: 1 }, [null], ['x'], [true], [[alice.id]], [String(alice.id)], Array(101).fill(alice.id)]) await refused(add({ ids }), 400, 'user_not_found', JSON.stringify(ids).slice(0, 20));
    assert.deepStrictEqual(await members(), [], 'nobody was let in');
    await ok(add({ ids: [alice.id, robin.id, alice.id], username: 'pat@example.com' }), 'three');
    assert.deepStrictEqual(await members(), ['alice', 'pat@example.com', 'robin']);
    assert.deepStrictEqual((await choices(sam)).map(u => u.username), ['admin']);
    await db.run(`DELETE FROM collection_members WHERE owner_id = ?`, [sam.id]);
    await db.run(`DELETE FROM users WHERE id = ?`, [mail.id]);
  });

  await testCase('MEM-2', 'going there ends the session and starts one of the same length', async () => {
    await refused(req('POST', '/api/members/switch', { as: sam, body: { owner_id: alice.id } }), 403, 'collection_gone', 'sam');
    for (const bad of ['x', -1, 1.5, {}, true]) {
      const res = await req('POST', '/api/members/switch', { as: robin, body: { owner_id: bad } });
      assert.ok([400, 403].includes(res.status), `owner_id ${JSON.stringify(bad)}: ${res.status}`);
    }
    const before = await db.get(`SELECT expires_at FROM sessions WHERE user_id = ?`, [robin.id]);
    there = await goTo(robin, alice.id);
    await refused(req('GET', '/api/collection', { as: robin }), 401, null, 'the old session');
    assert.deepStrictEqual(await db.all(`SELECT expires_at FROM sessions WHERE user_id = ?`, [robin.id]), [before]);
    const { user } = await ok(req('GET', '/api/auth/me', { as: there }), 'me');
    assert.strictEqual(user.id, alice.id);
    assert.strictEqual(user.actor_id, robin.id);
    assert.strictEqual(user.username, 'robin');
    assert.strictEqual(user.role, 'member');
    assert.deepStrictEqual(user.collection_of, { id: alice.id, username: 'alice' });
    assert.ok(!user.has_tcg_api_key && !user.share_enabled && !user.share_token, 'nothing of her account');
    assert.deepStrictEqual(await cardsOf(there), [ids.dealt, ids.card]);
  });

  await testCase('MEM-3', 'what the helper does is in her collection, under their name', async () => {
    ids.added = (await ok(req('POST', '/api/collection', { as: there, body: { card_id: 'mem-3' } }), 'add')).id;
    await ok(req('PUT', `/api/collection/${ids.card}`, { as: there, body: { condition: 'Lightly Played' } }), 'edit');
    assert.deepStrictEqual(await cardsOf(alice), [ids.dealt, ids.card, ids.added]);
    const { events } = await ok(req('GET', `/api/collection/${ids.card}/history`, { as: alice }), 'history');
    assert.strictEqual(events[0].by_name, 'robin');
    assert.strictEqual(events[events.length - 1].by_name, null, 'her own change names nobody');
    const place = await ok(req('POST', '/api/locations', { as: there, body: { name: 'Shared box', type: 'Box' } }), 'box');
    assert.ok((await ok(req('GET', '/api/locations', { as: alice }), 'boxes')).some(l => l.id === place.id));
    const deck = await ok(req('POST', '/api/decks', { as: there, body: { name: 'Together', game: 'pokemon' } }), 'deck');
    assert.ok((await ok(req('GET', '/api/decks', { as: alice }), 'decks')).some(d => d.id === deck.id));
    // Large enough a body to come in several pieces, which is where the name could get lost.
    const rows = [{ card_id: 'mem-1', name: 'Oakling', quantity: 1, game: 'pokemon', notes: 'x'.repeat(200000) }];
    await ok(req('POST', '/api/import', { as: there, body: { format: 'json', data: rows } }), 'import');
    const last = await db.get(`SELECT e.entry_id, a.actor_name FROM collection_events e LEFT JOIN collection_event_actors a ON a.event_id = e.id ORDER BY e.id DESC LIMIT 1`);
    assert.ok(last.entry_id > ids.added && last.actor_name === 'robin', 'an import too');
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection WHERE user_id = ?`, [robin.id])).n, 1, 'their own cards are as they were');
  });

  await testCase('MEM-4', 'her account stays hers', async () => {
    const no = [
      ['GET', '/api/notes'], ['PUT', `/api/notes/${ids.note}`, { body: 'x' }], ['GET', '/api/transfers'], ['GET', '/api/friends'],
      ['GET', '/api/notifications'], ['GET', '/api/backup'], ['POST', '/api/backup/restore', {}], ['GET', '/api/auth/api-key'],
      ['POST', '/api/auth/api-key'], ['PUT', '/api/auth/settings', { password: 'new' }], ['PUT', '/API/auth/Settings/', { share_enabled: true }],
      ['GET', '/api/admin/users'], ['PUT', '/api/settings', {}], ['DELETE', '/api/collection/trash'],
      ['GET', '/api/members/choices'], ['POST', '/api/members', { username: 'sam' }], ['DELETE', `/api/members/${robin.id}`],
      ['DELETE', '/api/account', { password: 'password123' }],
    ];
    const account = () => db.get(`SELECT * FROM users WHERE id = ?`, [alice.id]);
    const before = await account();
    for (const [method, url, body] of no) await refused(req(method, url, { as: there, body }), 403, 'owner_only', `${method} ${url}`);
    assert.deepStrictEqual(await account(), before);
    assert.deepStrictEqual(await ok(req('GET', '/api/stats/waiting', { as: there }), 'waiting'), { offers: 0, notes: 0 });
    await refused(req('POST', '/api/sealed/purchases', { as: there, body: { product_name: 'Box', game: 'pokemon', available_to_all: true } }), 403, 'owner_only', 'for everybody');
    const { purchase } = await ok(req('POST', '/api/sealed/purchases', { as: there, body: { product_name: 'Box', game: 'pokemon', quantity: 3 } }), 'sealed');
    await refused(req('PUT', `/api/sealed/purchases/${purchase.id}`, { as: there, body: { quantity: 1 } }), 403, 'owner_only', 'fewer');
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM sealed_units WHERE purchase_id = ?`, [purchase.id])).n, 3);
    await ok(req('PUT', `/api/sealed/purchases/${purchase.id}`, { as: there, body: { quantity: 4, available_to_all: false } }), 'more');
    const price = (as, unit_price) => req('PUT', `/api/sealed/purchases/${purchase.id}`, { as, body: { unit_price } });
    const typed = async () => (await db.get(`SELECT MAX(split_total) AS total FROM sealed_units WHERE purchase_id = ?`, [purchase.id])).total;
    await ok(price(there, 90), 'a price');
    await db.run(`UPDATE sealed_units SET split_total = 80 WHERE id = (SELECT MIN(id) FROM sealed_units WHERE purchase_id = ?)`, [purchase.id]);
    await refused(price(there, 100), 403, 'owner_only', 'a price that forgets the total typed for a box');
    await ok(price(there, 90), 'the same price');
    assert.strictEqual(await typed(), 80);
    await ok(price(alice, 100), 'her own to change');
    assert.strictEqual(await typed(), null);
  });

  await testCase('MEM-4b', 'no page the helper can read says what is private to her', async () => {
    const { ALLOWED } = require('../../src/members/access');
    const at = { '/collection/:id': ids.dealt, '/purchases/:id': ids.box, '/units/:id': ids.unit };
    const urls = ALLOWED.filter(one => one.startsWith('GET ')).map((one) => {
      const url = one.slice(4);
      const known = Object.keys(at).find(part => url.includes(part));
      return url.replace(/:\w+/, String(known ? at[known] : 1));
    });
    const reads = [...urls, `/api/collection/${ids.card}`, '/api/sealed/units?purchase_id=' + ids.box, '/api/export?format=json', '/api/export?format=csv'];
    for (const url of reads) {
      const res = await req('GET', url, { as: there });
      for (const [what, text] of Object.entries(SECRET)) assert.ok(!res.text.includes(text), `GET ${url} says her ${what}`);
    }
    const looked = await req('POST', '/api/collection/lookup', { as: there, body: { entry_ids: [ids.dealt], ids: [ids.dealt] } });
    assert.ok(!looked.text.includes(SECRET.contact), 'lookup');
    // She reads it herself, or the above would show nothing.
    for (const url of [`/api/collection/${ids.dealt}`, '/api/sealed/purchases']) assert.ok((await req('GET', url, { as: alice })).text.includes(SECRET.contact), url);
    await refused(req('PUT', `/api/tags/${ids.tag}`, { as: there, body: { shared: true } }), 403, 'owner_only', 'a public tag');
    await ok(req('PUT', `/api/tags/${ids.tag}`, { as: there, body: { name: 'Ours' } }), 'a new name');
  });

  await testCase('MEM-4c', 'how the app looks to the helper is theirs', async () => {
    await ok(req('PUT', '/api/members/prefs', { as: there, body: { ui_prefs: { currency: 'EUR' } } }), 'prefs');
    await refused(req('PUT', '/api/members/prefs', { as: there, body: { ui_prefs: { currency: 7 } } }), 400, 'invalid_ui_prefs', 'nonsense');
    const prefs = async (id) => (await db.get(`SELECT ui_prefs FROM users WHERE id = ?`, [id])).ui_prefs;
    assert.ok((await prefs(robin.id)).includes('EUR'));
    assert.strictEqual(await prefs(alice.id), null);
  });

  await testCase('MEM-5', 'what the helper deletes she can put back', async () => {
    await ok(req('DELETE', `/api/collection/${ids.added}?trash=0`, { as: there }), 'delete for good');
    const { batches } = await ok(req('GET', '/api/collection/trash', { as: alice }), 'trash');
    assert.ok(batches.some(b => b.cards.some(c => c.entry_id === ids.added)));
    await refused(req('DELETE', `/api/collection/trash/${batches[0].batch_id}`, { as: there }), 403, 'owner_only', 'forever');
    await ok(req('POST', `/api/collection/trash/${batches[0].batch_id}/restore`, { as: there }), 'restore');

    const gone = await ok(req('DELETE', `/api/notes/${ids.note}`, { as: alice }), 'she deletes a note');
    const seen = await req('GET', '/api/collection/trash', { as: there });
    assert.ok(!seen.text.includes('alice-secret') && !seen.text.includes('Private'), 'her note shows');
    await refused(req('POST', `/api/collection/trash/${gone.trash_batch}/restore`, { as: there }), 404, null, 'her note');
    await ok(req('POST', `/api/collection/trash/${gone.trash_batch}/restore`, { as: alice }), 'she restores it');
  });

  await testCase('MEM-6', 'the helper undoes their own changes and not hers', async () => {
    const batchOf = async (id) => (await db.get(`SELECT batch_id FROM collection_events WHERE entry_id = ? AND batch_id IS NOT NULL ORDER BY id DESC LIMIT 1`, [id]))?.batch_id;
    const edit = (as, condition) => ok(req('POST', '/api/collection/bulk', { as, body: { entry_ids: [ids.card], action: 'condition', value: condition } }), 'bulk');
    await edit(alice, 'Heavily Played');
    const hers = await batchOf(ids.card);
    assert.ok(hers, 'a batch to undo');
    await refused(req('POST', `/api/collection/history/${hers}/undo`, { as: there }), 404, null, 'hers');
    assert.strictEqual((await db.get(`SELECT condition FROM collection WHERE id = ?`, [ids.card])).condition, 'Heavily Played');
    await edit(there, 'Damaged');
    const theirs = await batchOf(ids.card);
    assert.notStrictEqual(theirs, hers);
    await ok(req('POST', `/api/collection/history/${theirs}/undo`, { as: there }), 'theirs');
    assert.strictEqual((await db.get(`SELECT condition FROM collection WHERE id = ?`, [ids.card])).condition, 'Heavily Played');
  });

  await testCase('MEM-7', 'an admin who helps is no admin there, and an API key goes nowhere', async () => {
    await ok(req('POST', '/api/members', { as: alice, body: { username: 'admin' } }), 'add the admin');
    const inside = await goTo(admin, alice.id);
    await refused(req('GET', '/api/admin/users', { as: inside }), 403, 'owner_only', 'admin page');
    assert.strictEqual((await ok(req('GET', '/api/auth/me', { as: inside }), 'me')).user.role, 'member');
    admin = await goTo(inside, null);
    await ok(req('GET', '/api/admin/users', { as: admin }), 'admin again at home');
    const { api_key: key } = await ok(req('POST', '/api/auth/api-key', { as: sam }), 'key');
    await ok(req('GET', '/api/collection', { as: bearer(key) }), 'the key works elsewhere');
    for (const url of ['/api/members', '/api/members/choices']) await refused(req('GET', url, { as: bearer(key) }), 403, 'api_key_refused', url);
  });

  await testCase('MEM-8', 'a backup keeps the names, and one from before still restores', async () => {
    const backup = await ok(req('GET', '/api/backup', { as: alice }), 'backup');
    const text = JSON.stringify(backup);
    assert.ok(text.includes('"by_name":"robin"'));
    await ok(req('POST', '/api/backup/restore', { as: sam, body: { backup } }), 'restore');
    const count = `SELECT COUNT(*) AS n FROM collection_event_actors a JOIN collection_events e ON e.id = a.event_id WHERE e.user_id = ? AND a.actor_name = 'robin'`;
    assert.ok((await db.get(count, [sam.id])).n > 0);
    await ok(req('POST', '/api/backup/restore', { as: sam, body: { backup: JSON.parse(text.replaceAll('"by_name":"robin"', '"by_name_old":1')) } }), 'an old one');
  });

  await testCase('MEM-8b', 'a deal is hers: no sales figures, and no taking a sale back', async () => {
    const copy = (await ok(req('POST', '/api/collection', { as: alice, body: { card_id: 'mem-3', purchase_price: 10 } }), 'add')).id;
    const { batchId } = await require('../../src/utils/collectionTrash').trashEntries([copy], alice.id, { event: 'sold' });
    const listed = async (as) => (await ok(req('GET', '/api/collection/trash', { as }), 'trash')).batches.some(b => b.batch_id === batchId);
    assert.deepStrictEqual([await listed(alice), await listed(there)], [true, false]);
    await refused(req('POST', `/api/collection/trash/${batchId}/restore`, { as: there }), 404, null, 'restore');
    assert.strictEqual((await ok(req('GET', '/api/stats', { as: there }), 'stats')).summary.realized, null);
    const worth = await ok(req('GET', '/api/stats/networth', { as: there }), 'worth');
    assert.deepStrictEqual([worth.realizedGain, worth.proceeds, worth.soldCount], [null, null, null]);
    assert.ok((await ok(req('GET', '/api/stats', { as: alice }), 'hers')).summary.realized);
    const events = async (as) => (await ok(req('GET', `/api/collection/${copy}/history`, { as }), 'history')).events.map(e => e.event);
    assert.deepStrictEqual([(await events(alice)).includes('sold'), (await events(there)).includes('sold')], [true, false]);
  });

  await testCase('MEM-8c', 'the trash is no way to share again, or to lose a copy', async () => {
    const shared = async () => (await db.get(`SELECT shared FROM tags WHERE id = ?`, [ids.tag])).shared;
    const offered = async (id) => (await db.get(`SELECT available_to_all FROM sealed_purchases WHERE id = ?`, [id])).available_to_all;
    const back = async (as, batch) => ok(req('POST', `/api/collection/trash/${batch}/restore`, { as }), 'restore');
    const { purchase } = await ok(req('POST', '/api/sealed/purchases', { as: alice, body: { product_name: 'Open box', game: 'pokemon', available_to_all: true } }), 'offer');
    for (const [as, open] of [[alice, 1], [there, 0]]) {
      await db.run(`UPDATE tags SET shared = 1 WHERE id = ?`, [ids.tag]);
      await back(as, (await ok(req('DELETE', `/api/tags/${ids.tag}`, { as: alice }), 'tag')).trash_batch);
      await back(as, (await ok(req('DELETE', `/api/sealed/purchases/${purchase.id}`, { as: alice }), 'box')).trash_batch);
      assert.deepStrictEqual([await shared(), await offered(purchase.id)], [open, open]);
    }
    const slab = { card_id: 'mem-1', grader: 'PSA', grade: '9', cert_number: '777' };
    const hers = (await ok(req('POST', '/api/collection', { as: alice, body: { ...slab, purchase_price: 500 } }), 'slab')).id;
    const { trash_batch: batch } = await ok(req('DELETE', `/api/collection/${hers}`, { as: there }), 'delete');
    const inTheWay = (await ok(req('POST', '/api/collection', { as: there, body: slab }), 'the same slab')).id;
    assert.strictEqual((await back(there, batch)).skipped, 1);
    assert.strictEqual((await back(alice, batch)).skipped, 1);
    await ok(req('DELETE', `/api/collection/${inTheWay}`, { as: alice }), 'out of the way');
    assert.strictEqual((await back(alice, batch)).restored, 1);
    assert.strictEqual((await db.get(`SELECT purchase_price FROM collection WHERE id = ?`, [hers])).purchase_price, 500);
  });

  await testCase('MEM-8d', 'cards a new rule puts out of a binder say so, and go back', async () => {
    const { id: box } = await ok(req('POST', '/api/locations', { as: alice, body: { name: 'By hand', type: 'Box', compartmentPlan: { count: 1, capacity: 20 } } }), 'box');
    const copy = (await ok(req('POST', '/api/collection', { as: alice, body: { card_id: 'mem-1', location_id: box } }), 'card')).id;
    const place = () => db.get(`SELECT location_id, compartment_id, position FROM collection WHERE id = ?`, [copy]);
    const was = await place();
    assert.strictEqual((await ok(req('PUT', `/api/locations/${box}`, { as: there, body: { game: 'mtg' } }), 'rule')).evicted, 1);
    const [moved] = (await ok(req('GET', `/api/collection/${copy}/history`, { as: alice }), 'history')).events;
    assert.deepStrictEqual([moved.event, moved.by_name], ['moved', 'robin']);
    await ok(req('PUT', `/api/locations/${box}`, { as: alice, body: { game: 'pokemon' } }), 'rule back');
    await ok(req('POST', `/api/collection/history/${moved.batch_id}/undo`, { as: alice }), 'undo');
    assert.strictEqual((await place()).location_id, was.location_id);
  });

  await testCase('MEM-8g', 'an order made by hand is hers to change, and a deleted wishlist is not public again', async () => {
    const { id: box } = await ok(req('POST', '/api/locations', { as: alice, body: { name: 'My order', type: 'Box', sort_order: 'custom', compartmentPlan: { count: 1, capacity: 20 } } }), 'box');
    const page = (await db.get(`SELECT id FROM compartments WHERE location_id = ?`, [box])).id;
    const order = async () => (await db.all(`SELECT card_id FROM collection WHERE compartment_id = ? ORDER BY position`, [page])).map(c => c.card_id);
    for (const [i, card] of ['mem-2', 'mem-3', 'mem-1'].entries()) {
      const { id } = await ok(req('POST', '/api/collection', { as: alice, body: { card_id: card } }), 'card');
      await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ?`, [box, page, (i + 1) * 1000, id]);
    }
    const byHand = await order();
    const sort = (as, sort_order) => req('PUT', `/api/locations/${box}`, { as, body: { sort_order } });
    await refused(sort(there, [{ by: 'name', dir: 'asc' }]), 403, 'owner_only', 'another order');
    await ok(sort(there, 'custom'), 'the same order');
    await ok(req('PUT', `/api/locations/${box}`, { as: there, body: { name: 'Our order' } }), 'a name');
    await refused(req('POST', `/api/locations/${box}/resort`, { as: there, body: {} }), 403, 'owner_only', 'closing it up');
    const places = await db.all(`SELECT id, compartment_id, position FROM collection WHERE compartment_id = ? ORDER BY position`, [page]);
    const copies = places.map(({ id, ...now }, i) => ({ id, now, was: { compartment_id: page, position: places[places.length - 1 - i].position } }));
    await refused(req('POST', `/api/locations/${box}/resort/undo`, { as: there, body: { copies } }), 403, 'owner_only', 'an order of their own, sent as an undo');
    await refused(req('PUT', `/api/locations/${box}`, { as: there, body: { type: 'Binder' } }), 403, 'owner_only', 'a binder');
    await refused(req('PUT', `/api/locations/${box}`, { as: there, body: { fixed_slots: [{ set_id: 'mem' }] } }), 403, 'owner_only', 'pockets by number');
    await ok(req('PUT', `/api/locations/${box}`, { as: there, body: { fixed_slots: null, sort_order: 'custom', type: 'Box' } }), 'a form that changes nothing');
    const { id: byName } = await ok(req('POST', '/api/locations', { as: there, body: { name: 'By name', type: 'Box', sort_order: [{ by: 'name', dir: 'asc' }], compartmentPlan: { count: 1, capacity: 20 } } }), 'a sorted box');
    const { id: other } = await ok(req('POST', '/api/locations', { as: there, body: { name: 'By hand too', type: 'Box', sort_order: 'custom', compartmentPlan: { count: 1, capacity: 20 } } }), 'another');
    const move = (to) => req('PATCH', `/api/compartments/${page}/reorder`, { as: there, body: { location_id: to } });
    await refused(move(byName), 403, 'owner_only', 'her row among sorted ones');
    await ok(move(other), 'among others by hand');
    await ok(move(box), 'and back');
    const filed = (await db.all(`SELECT id FROM collection WHERE compartment_id = ?`, [page])).map(c => c.id);
    for (const to of [box, byName]) {
      await refused(req('POST', `/api/locations/${to}/apply-all`, { as: there, body: { entry_ids: filed } }), 403, 'owner_only', 'putting them away again');
    }
    assert.deepStrictEqual(await order(), byHand);

    const { id: binder } = await ok(req('POST', '/api/locations', { as: alice, body: { name: 'Pockets', type: 'Binder', sort_order: 'custom', compartmentPlan: { count: 1, capacity: 9 } } }), 'binder');
    const sheet = (await db.get(`SELECT id FROM compartments WHERE location_id = ?`, [binder])).id;
    const pair = [];
    for (const [i, card] of ['mem-1', 'mem-2'].entries()) {
      const { id } = await ok(req('POST', '/api/collection', { as: alice, body: { card_id: card } }), 'card');
      await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ?`, [binder, sheet, (i * 3 + 1) * 1000, id]);
      pair.push(id);
    }
    const pockets = () => db.all(`SELECT id, location_id, compartment_id, position FROM collection WHERE id IN (?, ?) ORDER BY id`, pair);
    const before = await pockets();
    await ok(req('POST', `/api/collection/${pair[0]}/place`, { as: there, body: { compartment_id: sheet, swap_with: pair[1] } }), 'swap');
    assert.notDeepStrictEqual(await pockets(), before);
    const { batch_id: swap } = await db.get(`SELECT batch_id FROM collection_events WHERE entry_id = ? ORDER BY id DESC LIMIT 1`, [pair[0]]);
    await ok(req('POST', `/api/collection/history/${swap}/undo`, { as: alice }), 'undo the swap');
    assert.deepStrictEqual(await pockets(), before);
    await ok(sort(alice, [{ by: 'name', dir: 'asc' }]), 'she may');
    await ok(sort(there, [{ by: 'name', dir: 'desc' }]), 'no order of hers to lose');

    await ok(req('POST', '/api/lists/default/items', { as: alice, body: { card_ids: ['mem-1'] } }), 'want');
    const { id } = await db.get(`SELECT id FROM card_lists WHERE user_id = ? AND is_default = 1`, [alice.id]);
    const { trash_batch: gone } = await ok(req('DELETE', `/api/lists/${id}`, { as: alice }), 'delete');
    await ok(req('POST', `/api/collection/trash/${gone}/restore`, { as: there }), 'restore');
    assert.strictEqual((await db.get(`SELECT is_default FROM card_lists WHERE id = ?`, [id])).is_default, 0);
  });

  await testCase('MEM-8e', 'details left out stay, and her list is kept when it is made anew', async () => {
    const { id: deck } = await ok(req('POST', '/api/decks', { as: alice, body: { name: 'Deck', game: 'pokemon', description: 'mine' } }), 'deck');
    await ok(req('PUT', `/api/decks/${deck}`, { as: there, body: { name: 'Deck 2' } }), 'rename');
    assert.strictEqual((await db.get(`SELECT description FROM decks WHERE id = ?`, [deck])).description, 'mine');
    await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'mem-2', 4)`, [deck]);
    const { list_id: list } = await ok(req('POST', `/api/decks/${deck}/missing-list`, { as: alice, body: {} }), 'list');
    await db.run(`UPDATE card_list_items SET notes = 'cheap ones' WHERE list_id = ?`, [list]);
    await ok(req('POST', `/api/decks/${deck}/missing-list`, { as: there, body: {} }), 'anew');
    const kept = await db.get(`SELECT rows_json FROM trash_items WHERE kind = 'list' AND item_id = ?`, [list]);
    assert.ok(kept?.rows_json.includes('cheap ones'));
  });

  await testCase('MEM-8f', 'a change meant for one collection is not made to another', async () => {
    const send = (as, id) => req('POST', '/api/collection', { headers: { ...as.headers, 'X-Bindarr-Collection': String(id) }, body: { card_id: 'mem-1' } });
    const before = await cardsOf(alice);
    await refused(send(there, robin.id), 409, 'other_collection', "Robin's own, sent from hers");
    await refused(send(sam, alice.id), 409, 'other_collection', 'hers, sent from home');
    assert.deepStrictEqual(await cardsOf(alice), before);
    await ok(send(there, alice.id), 'hers');
    await refused(req('PUT', '/api/custom-cards/custom-1', { as: there, body: { name: 'X' } }), 403, 'owner_only', 'a custom card');
  });

  await testCase('MEM-9', 'taken out, the next request says so and the way home is open', async () => {
    await ok(req('DELETE', `/api/members/${robin.id}`, { as: alice }), 'remove');
    await refused(req('GET', '/api/collection', { as: there }), 403, 'collection_gone', 'read');
    await refused(req('POST', '/api/collection', { as: there, body: { card_id: 'mem-1' } }), 403, 'collection_gone', 'write');
    await refused(req('GET', '/api/auth/me', { as: there }), 403, 'collection_gone', 'me');
    await refused(req('POST', '/api/members/switch', { as: there, body: { owner_id: alice.id } }), 403, 'collection_gone', 'again');
    robin = { ...robin, ...await goTo(there, null) };
    assert.deepStrictEqual(await cardsOf(robin), [ids.own]);
    assert.strictEqual((await ok(req('GET', '/api/auth/me', { as: robin }), 'me')).user.collection_of, null);
  });

  await testCase('MEM-10', 'leaving, and deleted accounts, leave nothing open', async () => {
    await ok(req('POST', '/api/members', { as: alice, body: { username: 'robin' } }), 'add');
    assert.deepStrictEqual((await ok(req('DELETE', `/api/members/helping/${alice.id}`, { as: robin }), 'leave')).helping, []);
    await ok(req('POST', '/api/members', { as: alice, body: { username: 'robin' } }), 'add');
    const inside = await goTo(robin, alice.id);
    await ok(req('DELETE', `/api/admin/users/${alice.id}`, { as: admin }), 'delete her account');
    await refused(req('GET', '/api/collection', { as: inside }), 403, 'collection_gone', 'her account is gone');
    await goTo(inside, null);
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection_members WHERE owner_id = ?`, [alice.id])).n, 0);
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM session_collections`)).n, 0);
  });
}

run()
  .then(() => 0, (err) => { console.error(err); return 1; })
  .then(async (code) => {
    if (srv) await srv.stop();
    await harness.cleanup(db, tmp);
    process.exit(code);
  });
