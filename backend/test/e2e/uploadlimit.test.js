// The hourly picture upload limit: the server's (ART_UPLOAD_LIMIT), a user's own
// set by an admin, -1 for unlimited and 0 for none.
const assert = require('assert');
const harness = require('./harness');
const tmp = harness.tempDatabase('uploadlimit');
const db = require('../../src/db');
const sharp = require('sharp');

(async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#888' } }).png().toBuffer();
  const image = `data:image/png;base64,${png.toString('base64')}`;
  await harness.prepare(db);
  const admin = await harness.admin(db);
  const alice = await harness.member(db, 'alice');
  const srv = await harness.startServer(tmp, { env: { ART_UPLOAD_LIMIT: '2' } });
  try {
    const card = await srv.request('POST', '/api/custom-cards', { as: alice, body: { name: 'Card', set_name: 'Set' } });
    assert.strictEqual(card.status, 201, card.text);
    const upload = () => srv.request('POST', `/api/card-art/${card.json.id}`, { as: alice, body: { image } });
    const setLimit = (art_upload_limit, as = admin) =>
      srv.request('PUT', `/api/admin/users/${alice.id}`, { as, body: { art_upload_limit } });

    assert.strictEqual((await upload()).status, 200);
    assert.strictEqual((await upload()).status, 200);
    assert.strictEqual((await upload()).status, 429, "the server's limit");

    assert.strictEqual((await setLimit(-1, alice)).status, 403, 'only an admin sets it');
    for (const bad of [-2, 1.5, '5']) assert.strictEqual((await setLimit(bad)).status, 400, `refuses ${bad}`);

    assert.strictEqual((await setLimit(-1)).status, 200);
    assert.strictEqual((await upload()).status, 200, 'unlimited');

    assert.strictEqual((await setLimit(0)).status, 200);
    const blocked = await upload();
    assert.strictEqual(blocked.status, 429);
    assert.match(blocked.json.error, /can't upload/);

    assert.strictEqual((await setLimit(10)).status, 200);
    assert.strictEqual((await upload()).status, 200, 'a limit of their own');

    const listed = (await srv.request('GET', '/api/admin/users', { as: admin })).json.find(u => u.id === alice.id);
    assert.deepStrictEqual([listed.art_upload_limit, listed.art_upload_default], [10, 2]);

    assert.strictEqual((await setLimit(null)).status, 200);
    assert.strictEqual((await upload()).status, 429, "back to the server's limit");
    console.log('Upload limit tests passed');
  } catch (error) {
    console.error(srv.tail());
    throw error;
  } finally {
    await srv.stop();
    await harness.cleanup(db, tmp);
  }
})().catch((error) => { console.error(error); process.exit(1); });
