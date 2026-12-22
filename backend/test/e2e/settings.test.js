// Every setting the Settings page saves, for an admin and for a member: send it
// as the page does, then read the account back the way a reload does.
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('settings');
const db = require('../../src/db');

let srv;

// What the page PUTs to /api/auth/settings, and what /api/auth/me then says.
const SAVES = [
  [{ share_enabled: true }, { share_enabled: 1 }],
  [{ share_locations: true }, { share_locations: 1 }],
  [{ trades_enabled: true }, { trades_enabled: true }],
  [{ tcg_api_key: 'tcg-key' }, { has_tcg_api_key: true }],
  [{ psa_api_token: 'psa-token' }, { has_psa_api_token: true }],
  [{ graded_price_api_key: 'graded-key' }, { has_graded_price_api_key: true }],
  [{ pokeinvest_api_key: 'sold-key' }, { has_pokeinvest_api_key: true }],
  [{ graded_price_provider: 'pokeinvest' }, { graded_price_provider: 'pokeinvest' }],
  [{ tcg_api_key: '' }, { has_tcg_api_key: false }],
  [{ nav_tabs: ['notes'] }, { nav_tabs: ['notes'] }],
  [{ ui_prefs: { currency: 'EUR' } }, {}],
  [{ ui_prefs: { default_game: 'mtg' } }, {}],
  [{ ui_prefs: { hidden_games: ['lorcana'], shown_games: [] } }, { ui_prefs: { currency: 'EUR', default_game: 'mtg', hidden_games: ['lorcana'], shown_games: [] } }],
  [{ value_by_condition: false }, { value_by_condition: false }],
  [{ default_price_paid: false }, { default_price_paid: false }],
];

async function main() {
  await harness.prepare(db);
  const admin = await harness.admin(db);
  const robin = await harness.member(db, 'robin');
  srv = await harness.startServer(tmp);

  for (const who of [admin, robin]) {
    const me = async () => (await srv.request('GET', '/api/auth/me', { as: who })).json.user;
    const put = async (body) => {
      const res = await srv.request('PUT', '/api/auth/settings', { as: who, body });
      assert.strictEqual(res.status, 200, `${who.username} ${JSON.stringify(body)}: ${res.text}`);
    };
    for (const [body, expected] of SAVES) {
      await put(body);
      const user = await me();
      for (const [key, value] of Object.entries(expected)) {
        assert.deepStrictEqual(user[key], value, `${who.username}: ${key} after ${JSON.stringify(body)}`);
      }
    }

    const before = (await me()).share_token;
    await put({ regenerate_share_token: true });
    assert.notStrictEqual((await me()).share_token, before, 'a new share link');

    let res = await srv.request('POST', '/api/auth/api-key', { as: who });
    assert.match(res.json.api_key, /^bnd_/);
    assert.strictEqual((await me()).has_api_key, true);
    await srv.request('DELETE', '/api/auth/api-key', { as: who });
    assert.strictEqual((await me()).has_api_key, false);

    res = await srv.request('POST', '/api/notifications/channels', { as: who, body: { type: 'ntfy', name: 'Phone', url: 'http://127.0.0.1:9', topic: 'cards' } });
    assert.ok(res.status < 300, res.text);
    const channel = res.json.id;
    await srv.request('PUT', `/api/notifications/channels/${channel}`, { as: who, body: { enabled: false } });
    await srv.request('PUT', '/api/notifications/prefs', { as: who, body: { price_enabled: true, price_pct: 25, price_abs: '', min_price: 2, include_wishlist: false } });
    res = await srv.request('GET', '/api/notifications', { as: who });
    assert.strictEqual(res.json.channels[0].enabled, false);
    assert.deepStrictEqual(
      [res.json.prefs.price_enabled, res.json.prefs.price_pct, res.json.prefs.price_abs, res.json.prefs.min_price, res.json.prefs.include_wishlist],
      [true, 25, null, 2, false]);
    await srv.request('DELETE', `/api/notifications/channels/${channel}`, { as: who });
    assert.deepStrictEqual((await srv.request('GET', '/api/notifications', { as: who })).json.channels, []);
    console.log(`PASS: ${who.username}: every setting is there after reading the account back`);
  }
}

main()
  .catch((error) => { console.error(error); if (srv) console.error(srv.tail()); process.exitCode = 1; })
  .finally(async () => { if (srv) await srv.stop(); await harness.cleanup(db, tmp); });
