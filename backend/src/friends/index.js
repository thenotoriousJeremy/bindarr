// The friends feed: what a server (server.js) and the phone (embedded/index.js) start,
// stop and run daily. docs/friends.md explains how the parts work together.
'use strict';

const { mode } = require('./address');
const composer = require('./composer');
const contact = require('./contact');
const { answer } = require('./exchange');
const { purge } = require('./feed');
const follow = require('./follow');
const { meetQuietly } = require('./members');
const { loadSharing } = require('./profile');
const shelf = require('./shelf');
const sync = require('./sync');
const { setOnPhone } = require('./transport');
const watch = require('./watch');

// Costs an install where nobody uses it a few indexed reads at startup, and nothing after.
async function start({ onPhone = false } = {}) {
  if (mode() === 'off') return;
  setOnPhone(onPhone);
  await loadSharing();
  await meetQuietly();
  watch.listen(composer.noticed);
  await composer.start(sync.wake);
  if (mode() === 'on') await sync.start();
  if (follow.available()) follow.start();
}

function stop() {
  watch.listen(null);
  composer.stop();
  sync.stop();
  follow.stop();
  contact.clear();
  shelf.clear();
}

// The answer to a friend's call, or null for "not found" (routes/friendExchange.js).
async function answerCall(raw) {
  if (mode() !== 'on') return null;
  const answered = await answer(raw);
  if (!answered) return null;
  if (answered.link) sync.heardFrom(answered.link.id);
  return answered.envelope;
}

module.exports = { start, stop, answerCall, purge };
