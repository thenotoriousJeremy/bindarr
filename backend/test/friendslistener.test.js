// The port only friends' servers call (friends/listener.js), with real requests: what
// answers there, with and without a certificate of one's own, and what a caller is told
// about an address it cannot use (friends/transport.js).
const assert = require('assert');
const fs = require('fs');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bindarr-friendslistener-${process.pid}-`));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.FRIENDS_ALLOW_PRIVATE = 'true';   // everything here is on this machine
delete process.env.DEFAULT_ADMIN_PASSWORD;
for (const name of ['FRIENDS', 'FRIENDS_PORT', 'FRIENDS_PUBLIC_URL', 'SSL_CERT_PATH', 'SSL_KEY_PATH', 'TRUST_PROXY']) delete process.env[name];

const axios = require('axios');
const db = require('../src/db');
const { listen } = require('../src/friends/listener');
const { answersAt, setOnPhone } = require('../src/friends/transport');
const { loadOrCreateCert } = require('../src/utils/tls');

const open = [];
let ready = true;

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer().listen(0, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
async function start(env = {}) {
  const port = await freePort();
  Object.assign(process.env, { FRIENDS_PORT: String(port), ...env });
  const server = listen({ isReady: () => ready });
  for (const name of ['FRIENDS_PORT', ...Object.keys(env)]) delete process.env[name];
  if (!server) return { port, server };
  open.push(server);
  await new Promise(resolve => server.once('listening', resolve));
  return { port, server };
}
const ask = (method, url, data) => axios({ method, url, data, headers: { 'Content-Type': 'application/json' }, validateStatus: () => true })
  .then(({ status }) => status);

async function testOnlyTheExchangeAnswers() {
  const { port } = await start();
  const at = `http://localhost:${port}`;
  assert.deepStrictEqual(await answersAt(at), { answers: true, problem: null });
  for (const elsewhere of ['/', '/index.html', '/api/health', '/api/friends', '/api/auth/config', '/api/collection']) {
    assert.strictEqual(await ask('get', at + elsewhere), 404, elsewhere);
  }
  const exchange = `${at}/api/friend-exchange`;
  assert.strictEqual(await ask('post', exchange, '{"v":1,"to":"somebody"}'), 404, 'a message for nobody here');
  assert.strictEqual(await ask('post', exchange, 'not json'), 400);
  assert.strictEqual(await ask('post', exchange, JSON.stringify({ c: 'x'.repeat(1100 * 1024) })), 413);
  ready = false;
  assert.deepStrictEqual(await answersAt(at), { answers: false, problem: 'unreachable' }, 'while the database is being brought up to date');
  ready = true;
}

async function testACertificateOfOnesOwn() {
  const { key, cert } = await loadOrCreateCert(path.join(dir, 'ssl'));
  const own = { SSL_CERT_PATH: path.join(dir, 'ssl', 'cert.pem'), SSL_KEY_PATH: path.join(dir, 'ssl', 'key.pem') };
  assert.ok(key && cert);
  const { port, server } = await start(own);
  assert.ok(server instanceof https.Server);
  const at = `https://localhost:${port}`;
  assert.deepStrictEqual(await answersAt(at), { answers: false, problem: 'certificate' }, 'one nobody vouches for');
  https.globalAgent.options.ca = cert;
  assert.deepStrictEqual(await answersAt(at), { answers: true, problem: null }, 'and one somebody does');
  delete https.globalAgent.options.ca;

  // One that cannot be read costs this port, not the server.
  const { error } = console;
  const said = [];
  console.error = (...words) => said.push(words.join(' '));
  const broken = await start({ ...own, SSL_CERT_PATH: path.join(dir, 'missing.pem') });
  console.error = error;
  assert.strictEqual(broken.server, null);
  assert.match(said.join('\n'), /Friends listener failed on port \d+: .*missing\.pem/);
}

async function testWhatAPhoneIsTold() {
  const port = await freePort();   // nobody there, which is all a phone sees of plain http
  assert.strictEqual((await answersAt(`http://localhost:${port}`)).problem, 'unreachable');
  setOnPhone(true);
  assert.strictEqual((await answersAt(`http://localhost:${port}`)).problem, 'insecure');
  assert.strictEqual((await answersAt(`https://localhost:${port}`)).problem, 'unreachable');
  setOnPhone(false);
}

async function testWhenThereIsNoSuchPort() {
  assert.strictEqual(listen({ isReady: () => true }), null, 'not asked for');
  assert.strictEqual((await start({ FRIENDS: 'local' })).server, null, 'nobody calls in');
  assert.strictEqual((await start({ FRIENDS: 'off' })).server, null);
  process.env.FRIENDS_PORT = '3001';
  assert.throws(() => listen({ isReady: () => true, taken: ['3001'] }), /must differ/);
  process.env.FRIENDS_PORT = 'http';
  assert.throws(() => listen({ isReady: () => true }), /between 1 and 65535/);
  delete process.env.FRIENDS_PORT;
}

(async () => {
  try {
    await db.initDb();
    for (const test of [testOnlyTheExchangeAnswers, testACertificateOfOnesOwn, testWhatAPhoneIsTold, testWhenThereIsNoSuchPort]) {
      await test();
      console.log(`PASS: ${test.name}`);
    }
    console.log('friendslistener passed');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    for (const server of open) { server.closeAllConnections(); server.close(); }
    await new Promise(resolve => { db.dbConnection.close(() => resolve()); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
})();
