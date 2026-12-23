// A word to the friends feed when an account's copies change (utils/collectionHistory
// recordEvents calls noticed). It says only whose and what kind: the composer reads the
// rest from the history itself, once the change is committed. Nothing listens until
// Friends has started, and a listener costs an account that does not use it one Set
// lookup (friends/composer.js).
//
// On its own so that recording history never loads the rest of the feature.
'use strict';

let listener = null;

module.exports = {
  listen: (fn) => { listener = fn; },
  noticed: (userId, events) => { if (listener) listener(userId, events); },
};
