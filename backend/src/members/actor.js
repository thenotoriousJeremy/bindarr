// Who is making a change, when that is not whose collection it is in.
//
// The card code knows only req.user.id, the owner. Whoever writes history
// (utils/collectionHistory.js) asks here who did it. Entered for a shared session and
// never otherwise, so a phone on its own, whose AsyncLocalStorage is a stand-in shared
// with the database lock (embedded/shims/async_hooks.js), never has a store of this kind.
'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const scope = new AsyncLocalStorage();

// After the body parsers: the stream they read from belongs to the connection, and what
// runs from its events would be outside.
const withActor = (req, res, next) => (req.sharedWith
  ? scope.run({ helper: { id: req.actor.id, name: req.actor.username } }, () => next())
  : next());

// The person helping, { id, name }, or null when it is the owner, or the server itself.
const helper = () => scope.getStore()?.helper ?? null;

module.exports = { withActor, helper };
