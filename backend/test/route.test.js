// utils/route.js: the one ending every route has. What the client is told, what is
// logged, and which errors are not failures at all.
const assert = require('assert');
const { route, Refusal } = require('../src/utils/route');

// A response that records what it was given.
function fakeRes() {
  const res = { statusCode: 200, headersSent: false, body: undefined, answers: 0 };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; res.headersSent = true; res.answers++; return res; };
  return res;
}

// Run a wrapped handler with console.error captured.
async function call(handler, res = fakeRes()) {
  const logged = [];
  const nexts = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await handler({ method: 'GET' }, res, (err) => nexts.push(err));
  } finally {
    console.error = original;
  }
  return { res, logged, nexts };
}

async function testSuccessPassesThrough() {
  const seen = [];
  const { res, logged, nexts } = await call(route('Failed', async (req, r, next) => {
    seen.push(req.method, typeof next);
    return r.json({ ok: true });
  }));
  assert.deepStrictEqual(seen, ['GET', 'function']);
  assert.deepStrictEqual(res.body, { ok: true });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.answers, 1);
  assert.deepStrictEqual([logged, nexts], [[], []]);
}

async function testAnUnexpectedErrorIsLoggedAndAnswered() {
  const secret = new Error('SQLITE_ERROR: no such column: x');
  const { res, logged, nexts } = await call(route('Failed to load notes', async () => { throw secret; }));
  assert.strictEqual(res.statusCode, 500);
  assert.deepStrictEqual(res.body, { error: 'Failed to load notes' }, 'the reason stays in the log');
  assert.deepStrictEqual(logged, [['Failed to load notes:', secret]], 'one line, with the error itself for its stack');
  assert.deepStrictEqual(nexts, []);

  // A handler that throws before its first await, or is not async at all.
  const sync = await call(route({ error: 'Import failed', code: 'import_failed' }, () => { throw secret; }));
  assert.strictEqual(sync.res.statusCode, 500);
  assert.deepStrictEqual(sync.res.body, { error: 'Import failed', code: 'import_failed' });
}

async function testARefusalIsAnAnswer() {
  const refused = (err) => call(route('Failed', async () => { throw err; }));
  const taken = await refused(new Refusal(409, 'Already there', 'taken', { name: 'Trades' }));
  assert.strictEqual(taken.res.statusCode, 409);
  assert.deepStrictEqual(taken.res.body, { error: 'Already there', code: 'taken', params: { name: 'Trades' } });
  assert.deepStrictEqual(taken.logged, [], 'not a failure, so not in the log');
  const plain = await refused(new Refusal(400, 'count must be a number'));
  assert.strictEqual(JSON.stringify(plain.res.body), '{"error":"count must be a number"}', 'no empty code or params');

  // A kind of refusal with more to say, thrown a call away.
  class Short extends Refusal { get body() { return { ...super.body, missing: ['Sol Ring'] }; } }
  const short = await refused(new Short(400, 'Not enough cards', 'short'));
  assert.deepStrictEqual(short.res.body, { error: 'Not enough cards', code: 'short', params: undefined, missing: ['Sol Ring'] });

  // One that stands for a failure behind it is worth a line: what it says, no stack.
  const down = await refused(new Refusal(502, 'The price service did not answer'));
  assert.strictEqual(down.res.statusCode, 502);
  assert.deepStrictEqual(down.logged, [['Failed:', 'The price service did not answer']]);
  // Another error with a status of its own is still a failure.
  const other = await refused(Object.assign(new Error('Not Found'), { status: 404 }));
  assert.deepStrictEqual([other.res.statusCode, other.logged.length], [500, 1]);
}

async function testAStartedAnswerIsNotAnsweredTwice() {
  for (const broken of [new Error('read failed half way'), new Refusal(400, 'too late')]) {
    const res = fakeRes();
    res.headersSent = true;
    const { logged, nexts } = await call(route('Could not export that.', async () => { throw broken; }), res);
    assert.strictEqual(res.answers, 0);
    assert.deepStrictEqual(nexts, [broken], 'handed on, so the connection is closed');
    if (!(broken instanceof Refusal)) assert.deepStrictEqual(logged, [['Could not export that:', broken]]);
  }
}

async function testAProviderErrorDoesNotLogItsRequest() {
  const err = Object.assign(new Error('Request failed with status code 401'), {
    isAxiosError: true, config: { headers: { 'X-Api-Key': 'very-secret' } },
  });
  const { logged } = await call(route('Search failed', async () => { throw err; }));
  assert.deepStrictEqual(logged, [['Search failed:', 'Request failed with status code 401']]);
}

function testAForgottenHandlerFailsAtStart() {
  assert.throws(() => route('Failed'), /needs a handler/);
}

(async () => {
  await testSuccessPassesThrough();
  await testAnUnexpectedErrorIsLoggedAndAnswered();
  await testARefusalIsAnAnswer();
  await testAStartedAnswerIsNotAnsweredTwice();
  await testAProviderErrorDoesNotLogItsRequest();
  testAForgottenHandlerFailsAtStart();
  console.log('route.test.js: all tests passed');
})().catch((err) => { console.error(err); process.exit(1); });
