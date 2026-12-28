// Self-signed TLS certificate: generated once, reused after, replaced on expiry.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { X509Certificate } = require('crypto');

const { loadOrCreateCert, startHttps, viaSelfSignedTls } = require('../src/utils/tls');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-tls-'));

  const first = await loadOrCreateCert(dir);
  assert.ok(first.selfSigned, 'generated cert is self-signed');
  assert.ok(first.key.includes('PRIVATE KEY'), 'key is PEM');
  const x509 = new X509Certificate(first.cert);
  // localhost + 127.0.0.1 must be covered, else the host itself gets a name
  // mismatch on top of the untrusted-issuer warning.
  assert.match(x509.subjectAltName, /DNS:localhost/);
  assert.match(x509.subjectAltName, /IP Address:127\.0\.0\.1/);
  assert.ok(new Date(x509.validTo) > new Date(), 'cert is valid now');

  // Reused, not regenerated: a phone that trusted the cert keeps working.
  const second = await loadOrCreateCert(dir);
  assert.strictEqual(second.cert, first.cert, 'existing cert reused');

  // Expired cert gets replaced instead of served.
  const past = new Date(Date.now() - 2 * 86400000);
  const stale = await require('selfsigned').generate(null, {
    notBeforeDate: past,
    notAfterDate: new Date(Date.now() - 86400000),
  });
  const expiredPem = stale.cert;
  fs.writeFileSync(path.join(dir, 'cert.pem'), expiredPem);
  const third = await loadOrCreateCert(dir);
  assert.notStrictEqual(third.cert, expiredPem, 'expired cert replaced');
  assert.ok(new Date(new X509Certificate(third.cert).validTo) > new Date(), 'replacement is valid');

  // A configured cert path that does not exist is an operator error, not a
  // reason to silently mint a self-signed cert they did not ask for.
  process.env.SSL_CERT_PATH = path.join(dir, 'nope.pem');
  process.env.SSL_KEY_PATH = path.join(dir, 'nope.key');
  await assert.rejects(() => loadOrCreateCert(dir), /unreadable/);
  delete process.env.SSL_CERT_PATH;
  delete process.env.SSL_KEY_PATH;

  // Which requests came in over our own self-signed listener (issue #201): the
  // frontend is served without a service worker there, since Safari's worker
  // cannot make requests under the certificate exception the page has.
  const net = require('net');
  const http = require('http');
  const https = require('https');
  const express = require('express');
  const freePort = () => new Promise(resolve => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const probe = express();
  probe.get('/probe', (req, res) => res.json({ selfSigned: viaSelfSignedTls(req) }));
  const ask = (mod, url, headers = {}) => new Promise((resolve, reject) => {
    mod.get(url, { rejectUnauthorized: false, headers, agent: false }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject);
  });
  assert.strictEqual(viaSelfSignedTls({ socket: { encrypted: true }, headers: {} }), false, 'no listener started yet');
  const tlsPort = await freePort();
  process.env.HTTPS_PORT = String(tlsPort);
  const tlsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-tls-listen-'));
  const tlsServer = await startHttps(probe, tlsDir);
  await new Promise(resolve => (tlsServer.listening ? resolve() : tlsServer.once('listening', resolve)));
  const plain = await new Promise(resolve => { const s = http.createServer(probe).listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    assert.deepStrictEqual(await ask(https, `https://127.0.0.1:${tlsPort}/probe`), { selfSigned: true }, 'the generated certificate');
    assert.deepStrictEqual(await ask(http, `http://127.0.0.1:${plain.address().port}/probe`), { selfSigned: false }, 'the plain HTTP port');
    process.env.TRUST_PROXY = '1';
    assert.deepStrictEqual(await ask(https, `https://127.0.0.1:${tlsPort}/probe`, { 'X-Forwarded-Proto': 'https' }), { selfSigned: false },
      'a reverse proxy in front: the browser saw its certificate');
    delete process.env.TRUST_PROXY;
    // The port already taken: said in the log, and the process goes on.
    const said = [];
    const { error } = console;
    console.error = (line) => said.push(String(line));
    const second = await startHttps(probe, tlsDir);
    await new Promise(resolve => setTimeout(resolve, 200));
    console.error = error;
    assert.ok(!second.listening);
    assert.ok(said.some(line => line.includes(String(tlsPort)) && line.includes('EADDRINUSE')), said.join());
  } finally {
    delete process.env.TRUST_PROXY;
    delete process.env.HTTPS_PORT;
    await new Promise(resolve => tlsServer.close(resolve));
    await new Promise(resolve => plain.close(resolve));
    fs.rmSync(tlsDir, { recursive: true, force: true });
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('tls.test.js OK');
})();
