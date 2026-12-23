// Runnable checks for graded-slab support (PSA cert lookup + collection grading).
//
// Nothing here touches the network. PSA meters its public API per token and a cert
// costs a request, so the client is exercised against a recorded payload and a
// stubbed transport — which is also the only way to test the failure branches
// (401, 404, an empty 200) without holding four deliberately-broken tokens.
//
// The behaviours worth locking down, in the order they bite:
//   1. A cert is cached forever and the cache hit needs NO token. Break this and
//      every collection view re-bills PSA for grades that cannot change.
//   2. 'AUTHENTIC' has no numeric grade. Parsing it as 0 makes an ungraded slab
//      sort below a PSA 1 and display as a grade the card never received.
//   3. grader 'Raw' clears grade and cert. Otherwise a cracked slab keeps a grade
//      it no longer claims, and every read depends on which column it consults.
//   4. One cert cannot be entered twice, and quantity cannot multiply a slab.
//
// No framework — plain node + assert. Run: `node test/slabgrading.test.js`
const assert = require('assert');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-slab-${process.pid}.db`);
// initDb only seeds the 'admin' user when this is set — the wizard creates the
// owner account otherwise, and these tests want a user id 1 to exist.
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const db = require('../src/db');
const psaApi = require('../src/psaApi');

// A PSA cert response in the documented shape. Charizard because it is the card
// people actually own graded, and the label really does read 'CHARIZARD-HOLO' —
// which is the string searchableName has to survive.
const CHARIZARD = {
  PSACert: {
    CertNumber: '82613901',
    Year: '1999',
    Brand: 'POKEMON GAME',
    Subject: 'CHARIZARD-HOLO',
    Category: 'TCG CARDS',
    CardNumber: '4',
    VarietyPedigree: '1ST EDITION',
    CardGrade: 'MINT 9',
    TotalPopulation: 1234,
    PopulationHigher: 567,
  },
};

(async () => {
  await db.initDb();

  // --- 1. Grade parsing --------------------------------------------------------
  assert.strictEqual(psaApi.parseGrade('GEM MT 10'), 10);
  assert.strictEqual(psaApi.parseGrade('MINT 9'), 9);
  assert.strictEqual(psaApi.parseGrade('NM-MT 8'), 8);
  assert.strictEqual(psaApi.parseGrade('MINT 9.5'), 9.5, 'half grades exist on BGS/CGC labels');
  // The one that matters: a genuine, encapsulated, UNGRADED card. Null, not 0.
  assert.strictEqual(psaApi.parseGrade('AUTHENTIC'), null, 'AUTHENTIC is not a grade of zero');
  assert.strictEqual(psaApi.parseGrade('AUTHENTIC ALTERED'), null);
  assert.strictEqual(psaApi.parseGrade(''), null);
  assert.strictEqual(psaApi.parseGrade(null), null);

  // --- 2. Cert numbers normalize to digits ------------------------------------
  // Users read these off a label and type them with spaces. cert_number is the
  // cache's primary key, so '8261 3901' must not become a second row for one slab.
  assert.strictEqual(psaApi.normalizeCertNumber('8261 3901'), '82613901');
  assert.strictEqual(psaApi.normalizeCertNumber('#82613901'), '82613901');
  assert.strictEqual(psaApi.normalizeCertNumber('abc'), '');

  // --- 3. PSA's label shorthand becomes something searchable ------------------
  // Searching 'CHARIZARD-HOLO' finds nothing; the card is named 'Charizard'.
  assert.strictEqual(psaApi.searchableName('CHARIZARD-HOLO'), 'CHARIZARD');
  assert.strictEqual(psaApi.searchableName('PIKACHU VMAX (SECRET)'), 'PIKACHU VMAX');
  assert.strictEqual(psaApi.searchableName('BLASTOISE 1ST EDITION'), 'BLASTOISE');

  for (const [subject, name] of [
    ['HO-OH-HOLO', 'HO-OH'], ['PORYGON-Z', 'PORYGON-Z'], ['MEWTWO-GX', 'MEWTWO-GX'], ['DARK CHARIZARD-HOLO-1ST EDITION', 'DARK CHARIZARD'],
    ['CHARIZARD-REVERSE HOLO', 'CHARIZARD'], ['CHARIZARD-REV.FOIL', 'CHARIZARD'], ['FA/UMBREON VMAX', 'UMBREON VMAX'], ['GOLDEEN', 'GOLDEEN'], ['', ''],
  ]) assert.strictEqual(psaApi.searchableName(subject), name, subject);

  // --- 3b. Which of the cards with that name and number it is -----------------
  const { byLabel, languageOnLabel } = require('../src/utils/slabLabel');
  const sets = new Map([
    ['base1', { date: '1999/01/09', code: 'BS' }], ['base4', { date: '2000/02/24', code: 'B2' }], ['base5', { date: '2000/04/24', code: 'TR' }],
    ['lea', { date: '1993-08-05', code: 'lea' }], ['leb', { date: '1993-10-04', code: 'leb' }],
    ['sv03.5', { date: '2023/09/22', code: 'MEW' }], ['svp', { date: '2023/01/01', code: 'SVP' }],
  ]);
  const card = (set_id, set_name, name) => ({ id: `${set_id}-${name}`, set_id, set_name, name });
  const charizards = [card('base4', 'Base Set 2', 'Charizard'), card('base5', 'Team Rocket', 'Dark Charizard'), card('base1', 'Base Set', 'Charizard')];
  const label = { brand: 'POKEMON GAME', subject: 'CHARIZARD-HOLO', year: '1999', variety: '' };
  let told = byLabel(label, charizards, sets);
  assert.strictEqual(told.best, 'base1-Charizard', 'the year tells Base Set from Base Set 2');
  assert.deepStrictEqual(told.cards.map(c => c.set_id), ['base1', 'base4', 'base5'], 'the others follow, the same name first');
  assert.strictEqual(byLabel({ ...label, year: '2000', brand: 'POKEMON BASE SET 2' }, charizards, sets).best, 'base4-Charizard');
  assert.strictEqual(byLabel({ ...label, year: '' }, charizards, sets).best, null, 'nothing tells them apart: the user does');
  // The only one there is of that name is the one, but not if it came out years later.
  assert.strictEqual(byLabel({ ...label, subject: 'DARK CHARIZARD-HOLO', year: '2000' }, charizards, sets).best, 'base5-Dark Charizard');
  assert.strictEqual(byLabel({ ...label, year: '2016' }, [charizards[0]], sets).best, null);
  assert.strictEqual(byLabel({ ...label, subject: 'PIKACHU' }, charizards, sets).best, null);
  assert.deepStrictEqual(byLabel(label, [], sets), { cards: [], best: null });
  // Same year, told apart by the name of the set.
  const lotus = [card('leb', 'Limited Edition Beta', 'Black Lotus'), card('lea', 'Limited Edition Alpha', 'Black Lotus')];
  assert.strictEqual(byLabel({ brand: 'MAGIC THE GATHERING ALPHA', subject: 'BLACK LOTUS', year: '1993' }, lotus, sets).best, 'lea-Black Lotus');
  assert.strictEqual(byLabel({ brand: 'MAGIC THE GATHERING', subject: 'BLACK LOTUS', year: '1993' }, lotus, sets).best, null);
  // The set's own code, whatever language the name of the card is in.
  const japanese = [card('S4a', 'シャイニースターV', 'リザードン'), card('SV2a', 'ポケモンカード151', 'リザードンex')];
  assert.strictEqual(byLabel({ brand: 'POKEMON JAPANESE SV2a-POKEMON 151', subject: 'CHARIZARD EX', year: '2023' }, japanese, sets).best, 'SV2a-リザードンex');
  const mews = [card('svp', 'Scarlet & Violet Black Star Promos', 'Mew ex'), card('sv03.5', '151', 'Mew ex')];
  assert.strictEqual(byLabel({ brand: 'POKEMON MEW EN-151', subject: 'MEW ex', year: '2023' }, mews, sets).best, 'sv03.5-Mew ex');

  for (const [brand, code] of [
    ['POKEMON JAPANESE SV2a-POKEMON 151', 'ja'], ['POKEMON GAME', null], ['', null], [undefined, null], ['POKEMON KOREAN', 'ko'],
    ['POKEMON SIMPLIFIED CHINESE', 'zh-cn'], ['POKEMON TRADITIONAL CHINESE', 'zh-tw'], ['MAGIC THE GATHERING ITALIAN LEGENDS', 'it'],
  ]) assert.strictEqual(languageOnLabel(brand), code, brand);

  // --- 4. normalizeCert reads the documented shape ----------------------------
  const norm = psaApi.normalizeCert(CHARIZARD, '82613901');
  assert.strictEqual(norm.grader, 'PSA');
  assert.strictEqual(norm.grade, 9);
  assert.strictEqual(norm.grade_label, 'MINT 9');
  assert.strictEqual(norm.subject, 'CHARIZARD-HOLO');
  assert.strictEqual(norm.card_number, '4');
  assert.strictEqual(norm.population, 1234);
  // Casing is read tolerantly, because PSA's has moved before and a cert costs a
  // request — a renamed field must not silently blank every stored cert.
  const camel = psaApi.normalizeCert({ psaCert: { certNumber: '1', cardGrade: 'GEM MT 10', subject: 'MEW' } }, '1');
  assert.strictEqual(camel.grade, 10, 'camelCase response still parses');
  assert.strictEqual(camel.subject, 'MEW');

  // --- 5. A cached cert resolves with NO token --------------------------------
  // The whole reason psa_cert has no staleness check. If this regresses, the app
  // starts demanding a token to display grades it already knows.
  await db.run(`INSERT OR REPLACE INTO psa_cert (cert_number, payload) VALUES (?, ?)`,
    ['82613901', JSON.stringify(CHARIZARD)]);
  const cached = await psaApi.lookupCert('8261 3901', ''); // no token, spaced input
  assert.strictEqual(cached.cached, true, 'must come from cache');
  assert.strictEqual(cached.grade, 9);

  // An UNKNOWN cert with no token is a setup error, not a lookup failure — the
  // two need different words, so the status must distinguish them.
  await assert.rejects(
    () => psaApi.lookupCert('99999999', ''),
    (e) => e.status === 400 && /token/i.test(e.message),
    'uncached + no token must say the token is missing'
  );
  // Each of them has a code, which is what the page translates.
  await assert.rejects(() => psaApi.lookupCert('99999999', ''), (e) => e.code === 'psa_no_key');
  await assert.rejects(() => psaApi.lookupCert('', 'tok'), (e) => e.status === 400);

  // --- 6. Failure branches map to the status the route passes through ---------
  const realGet = psaApi.client.get;
  const failWith = (status) => { psaApi.client.get = async () => { const e = new Error('x'); e.response = { status }; throw e; }; };
  try {
    // PSA's 401 goes out as 403: a 401 from Bindarr would read as the user's own
    // session ending, and the app signs out on that.
    failWith(401);
    await assert.rejects(() => psaApi.lookupCert('11111111', 'bad'), (e) => e.status === 403 && e.code === 'psa_key_refused');
    failWith(404);
    await assert.rejects(() => psaApi.lookupCert('22222222', 'tok'), (e) => e.status === 404 && e.code === 'psa_unknown' && e.params.number === '22222222');
    failWith(429);
    await assert.rejects(() => psaApi.lookupCert('33333333', 'tok'), (e) => e.status === 429 && e.code === 'psa_limit');
    failWith(500);
    await assert.rejects(() => psaApi.lookupCert('33333333', 'tok'), (e) => e.status === 502 && e.code === 'psa_no_answer');

    // A 200 carrying nothing useful. PSA answers this for some unknown numbers
    // instead of 404, and caching it would bake a permanent "no such card" in for
    // what is probably a typo.
    psaApi.client.get = async () => ({ data: { PSACert: {} } });
    await assert.rejects(() => psaApi.lookupCert('44444444', 'tok'), (e) => e.status === 404);
    const leaked = await db.get(`SELECT cert_number FROM psa_cert WHERE cert_number = '44444444'`);
    assert.strictEqual(leaked, undefined, 'an empty response must not be cached');

    // A good response IS cached, and the second call spends no request.
    let calls = 0;
    psaApi.client.get = async () => { calls++; return { data: CHARIZARD }; };
    await db.run(`DELETE FROM psa_cert WHERE cert_number = '82613901'`);
    const fresh = await psaApi.lookupCert('82613901', 'tok');
    assert.strictEqual(fresh.cached, false);
    assert.strictEqual(calls, 1);
    const again = await psaApi.lookupCert('82613901', 'tok');
    assert.strictEqual(again.cached, true);
    assert.strictEqual(calls, 1, 'a second lookup must not hit the network');
  } finally {
    psaApi.client.get = realGet;
  }

  // --- 7. The collection columns and their constraints -----------------------
  const cols = await db.all(`PRAGMA table_info(collection)`);
  for (const c of ['grader', 'grade', 'cert_number']) {
    assert.ok(cols.some(x => x.name === c), `collection must have ${c}`);
  }
  assert.strictEqual(cols.find(x => x.name === 'grade').type, 'REAL', 'grade must be REAL for half grades');

  const user = await db.get(`SELECT id FROM users LIMIT 1`);
  await db.run(`INSERT OR REPLACE INTO card_cache (id, name, game) VALUES ('test-slab-card', 'Charizard', 'pokemon')`);
  const add = (grader, grade, cert) => db.run(
    `INSERT INTO collection (card_id, user_id, quantity, grader, grade, cert_number) VALUES ('test-slab-card', ?, 1, ?, ?, ?)`,
    [user.id, grader, grade, cert]
  );

  // The CHECK constraint is the last line of defence if a route forgets to validate.
  await assert.rejects(() => add('NGA', 9, null), /CHECK|constraint/i, 'unknown grader must be rejected');

  // One cert, one slab. The partial unique index is what makes a second entry an
  // error rather than a second copy.
  await add('PSA', 9, '82613901');
  await assert.rejects(() => add('PSA', 9, '82613901'), /UNIQUE|constraint/i, 'a cert cannot be entered twice');
  // Different grader, same digits: not a duplicate. PSA and CGC number
  // independently, so the index is on the pair.
  await add('CGC', 9.5, '82613901');

  // Raw rows are the overwhelming majority and have no cert — a non-partial UNIQUE
  // would have collapsed them into one, which is why the index carries a WHERE.
  await add('Raw', null, null);
  await add('Raw', null, null);
  await add('Raw', null, null);
  const raws = await db.get(`SELECT COUNT(*) n FROM collection WHERE card_id = 'test-slab-card' AND grader = 'Raw'`);
  assert.strictEqual(raws.n, 3, 'many raw copies must coexist');

  await db.run(`DELETE FROM collection WHERE card_id = 'test-slab-card'`);
  await db.run(`DELETE FROM card_cache WHERE id = 'test-slab-card'`);

  // --- 8. The cert route is mounted where the client calls it ----------------
  // This router is mounted at '/api', NOT at '/api/collection', so every route in
  // it spells its own full path. Declaring '/cert/:certNumber' put the endpoint at
  // /api/cert/... while the client asked for /api/collection/cert/... — and the
  // symptom was a 401, not a 404, because the auth middleware runs before routing
  // and answers first for any unmatched path under /api. Nothing short of a real
  // request revealed it, so the mounted path is asserted directly.
  const routes = require('../src/routes/collection').stack
    .filter(l => l.route)
    .map(l => l.route.path);
  assert.ok(
    routes.includes('/collection/cert/:certNumber'),
    `cert route must be at /collection/cert/:certNumber, found: ${routes.filter(p => p.includes('cert'))}`
  );

  // --- 9. What the page is told about a number --------------------------------
  // The cards come from the card source; here a stand-in for it answers.
  const cardApi = require('../src/utils/cardApi');
  const express = require('express');
  const app = express();
  app.use((req, res, next) => { req.user = { id: user.id, tcg_api_key: '', psa_api_token: '' }; next(); });
  app.use('/api', require('../src/routes/collection'));
  const server = app.listen(0);
  await new Promise(done => server.once('listening', done));
  const ask = async (number) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/collection/cert/${number}`);
    return { status: res.status, body: await res.json() };
  };
  const keep = (number, fields) => db.run('INSERT OR REPLACE INTO psa_cert (cert_number, payload) VALUES (?, ?)',
    [number, JSON.stringify({ PSACert: { ...CHARIZARD.PSACert, CertNumber: number, ...fields } })]);
  const realApi = cardApi.apiForGame;
  const asked = [];
  let answer = () => charizards.map(c => ({ ...c, supertype: 'Pokémon' }));
  cardApi.apiForGame = async (game, lang) => ({
    searchCards: async (what) => { asked.push({ game, lang, ...what }); return { cards: answer(what) }; },
  });
  try {
    await db.run(`INSERT OR REPLACE INTO sets (id, name, release_date, game) VALUES ('base1', 'Base Set', '1999/01/09', 'pokemon'), ('base4', 'Base Set 2', '2000/02/24', 'pokemon')`);
    let { status, body } = await ask('82613901');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.best, 'base1-Charizard');
    assert.strictEqual(body.candidates[0].id, 'base1-Charizard');
    assert.strictEqual(body.candidates[0].game, 'pokemon');
    assert.strictEqual(body.candidates[0].owned_qty, 0);
    assert.deepStrictEqual([body.game, body.language, body.held, body.unanswered], ['pokemon', null, null, false]);
    assert.deepStrictEqual([asked[0].name, asked[0].number, asked[0].scope, asked[0].lang], ['CHARIZARD', '4', 'internet', null]);

    // It is in the collection already.
    await db.run(`INSERT OR REPLACE INTO card_cache (id, name, game) VALUES ('test-slab-card', 'Charizard', 'pokemon')`);
    const { lastID } = await add('PSA', 9, '82613901');
    ({ body } = await ask('8261 3901'));
    assert.strictEqual(body.held, lastID);
    await db.run(`DELETE FROM collection WHERE card_id = 'test-slab-card'`);

    // A Japanese card is looked for among the Japanese ones, by the Pokémon's name there.
    await keep('10000001', { Brand: 'POKEMON JAPANESE SV2a-POKEMON 151', Subject: 'CHARIZARD EX', CardNumber: '201', Year: '2023' });
    answer = () => japanese.map(c => ({ ...c, supertype: 'Pokémon' }));
    ({ body } = await ask('10000001'));
    const last = asked[asked.length - 1];
    assert.deepStrictEqual([last.lang, last.name, last.number], ['ja', 'リザードン', '201']);
    assert.deepStrictEqual([body.language, body.best], ['Japanese', 'SV2a-リザードンex']);
    // Magic's printings are the same in every language, so it is found in English.
    await keep('10000002', { Brand: 'MAGIC THE GATHERING ITALIAN LEGENDS', Subject: 'MANA DRAIN', CardNumber: '', Year: '1995' });
    answer = () => [];
    ({ body } = await ask('10000002'));
    assert.deepStrictEqual([body.game, body.language, body.candidates, body.best], ['mtg', 'Italian', [], null]);

    // Another name for it: the first word and the number find the card.
    await keep('10000003', { Brand: 'POKEMON SHINING LEGENDS', Subject: 'MEWTWO GX', CardNumber: '78', Year: '2017' });
    answer = ({ name }) => (name === 'MEWTWO' ? [card('sm35', 'Shining Legends', 'Mewtwo-GX')] : []);
    ({ body } = await ask('10000003'));
    assert.strictEqual(body.best, 'sm35-Mewtwo-GX');

    // The card source is down: what PSA says still comes.
    answer = () => { throw new Error('UPSTREAM_UNAVAILABLE'); };
    ({ status, body } = await ask('10000003'));
    assert.deepStrictEqual([status, body.unanswered, body.candidates, body.cert.grade], [200, true, [], 9]);

    // Not a card of any game here: nothing is looked for.
    const before = asked.length;
    await keep('10000004', { Brand: 'FLEER', Category: 'BASKETBALL CARDS', Subject: 'MICHAEL JORDAN', CardNumber: '57' });
    ({ body } = await ask('10000004'));
    assert.deepStrictEqual([body.game, body.candidates, asked.length], [null, [], before]);

    ({ status, body } = await ask('99999999'));
    assert.deepStrictEqual([status, body.code], [400, 'psa_no_key']);
  } finally {
    cardApi.apiForGame = realApi;
    server.close();
  }

  console.log('slabgrading self-check passed');
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
