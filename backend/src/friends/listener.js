// FRIENDS_PORT: a port of its own for friends' servers to call, and nothing else.
//
// Friends on other servers have to reach this one, and many people do not want their
// whole Bindarr on the internet for that. With this they forward one port on which a
// single path answers, and only to messages sealed for somebody here. FRIENDS_PUBLIC_URL
// says what that port is called from outside.
//
// It speaks HTTPS with a certificate of the operator's own (SSL_CERT_PATH), and plain HTTP
// otherwise. The messages are sealed either way, but a phone only calls https. The
// certificate Bindarr makes for itself (utils/tls.js) is no use here: no other server or
// phone accepts it, and there is no page on which to click past the warning.
//
// Server only: a phone has no ports, so friends/index.js, which it bundles, leaves this
// to server.js.
'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const { EXCHANGE_PATH, mode } = require('./address');
const { trustProxySetting } = require('../middleware/auth');
const { whenReady } = require('../routes/mounts');

function serverFor(app) {
  const { SSL_CERT_PATH: cert, SSL_KEY_PATH: key } = process.env;
  return cert && key ? https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, app) : http.createServer(app);
}

function listen({ isReady, taken = [] }) {
  if (!process.env.FRIENDS_PORT || mode() !== 'on') return null;
  const port = Number(process.env.FRIENDS_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('FRIENDS_PORT must be an integer between 1 and 65535');
  if (taken.map(Number).includes(port)) throw new Error('FRIENDS_PORT must differ from the other ports Bindarr listens on');

  const app = express();
  app.disable('x-powered-by');
  const proxy = trustProxySetting(process.env.TRUST_PROXY);
  if (proxy.value !== undefined) app.set('trust proxy', proxy.value);
  app.use(EXCHANGE_PATH, whenReady(isReady), express.json({ limit: '1mb' }), require('../routes/friendExchange'));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  // A body that is not JSON, or too much of it.
  app.use((error, req, res, next) => (res.headersSent ? next(error) : res.status(error.status || 500).json({ error: 'Bad request' })));

  const failed = (error) => console.error(`Friends listener failed on port ${port}:`, error.message);
  try {
    const server = serverFor(app);
    server.on('error', failed);
    return server.listen(port, '0.0.0.0', () => console.log(`Friends listener running on port ${port} (${server instanceof https.Server ? 'HTTPS' : 'HTTP'})`));
  } catch (error) {
    failed(error);   // a certificate that cannot be read; the rest of Bindarr still works
    return null;
  }
}

module.exports = { listen };
