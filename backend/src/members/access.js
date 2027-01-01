// What somebody can reach while they are in another user's collection.
//
// One list, asked by the authentication gate (middleware/auth.js), which every route
// that needs a login passes. A route that is not on it is refused, so one that is added
// later stays closed until somebody decides about it here: test/memberaccess.test.js
// fails until then.
//
// ALLOWED and REFUSED spell a route as its router does. They are matched by an Express
// router, so letter case, a trailing slash and HEAD mean here what they mean there.
// Refusals come first: DELETE /collection/:id would also take DELETE /collection/trash.
'use strict';

// Whole areas that belong to the account and not to its cards.
const REFUSED_AREAS = [
  '/api/account', '/api/admin', '/api/backup', '/api/friends', '/api/notes', '/api/notifications', '/api/transfers',
];

const REFUSED = [
  'GET /api/auth/api-key', 'POST /api/auth/api-key', 'DELETE /api/auth/api-key', 'PUT /api/auth/settings',
  'PUT /api/settings',
  // Who is in the collection is the owner's to say.
  'GET /api/members/choices', 'POST /api/members', 'DELETE /api/members/:id',
  // Gone forever, with nothing in the trash.
  'DELETE /api/collection/trash', 'DELETE /api/collection/trash/:batch',
  'DELETE /api/custom-cards/:id', 'DELETE /api/custom-cards/sets/:id', 'DELETE /api/card-art/:cardId',
  // Offers the owner's products to everybody on the server.
  'PUT /api/sealed/purchases/bulk-sharing',
  // What is inside a product is shared by the whole server.
  'POST /api/sealed/templates', 'DELETE /api/sealed/templates/:id',
  // So is a custom card, and its set is renamed for everybody with it.
  'PUT /api/custom-cards/:id',
];

const ALLOWED = [
  'GET /api/auth/me', 'POST /api/auth/logout',
  'GET /api/members', 'POST /api/members/switch', 'DELETE /api/members/helping/:id', 'PUT /api/members/prefs',

  'GET /api/collection/trash', 'POST /api/collection/trash/:batch/restore',
  'GET /api/find', 'GET /api/find/every', 'GET /api/find/printings', 'GET /api/find/all', 'GET /api/find/elsewhere',
  'ALL /api/search', 'GET /api/collection/cert/:certNumber', 'GET /api/cards/:id/printing',
  'GET /api/scan-sets', 'POST /api/scan-match',
  'GET /api/collection', 'GET /api/collection/:id', 'POST /api/collection/lookup', 'PUT /api/collection/:id',
  'POST /api/collection/:id/market-value/fetch', 'DELETE /api/collection/:id', 'POST /api/collection',
  'POST /api/collection/bulk-add', 'POST /api/collection/:id/place', 'POST /api/collection/restore-placement',
  'POST /api/collection/bulk', 'POST /api/collection/edit',
  'GET /api/collection/:id/history', 'POST /api/collection/history/:batch/undo',
  'POST /api/card-art/:cardId',

  'GET /api/locations', 'POST /api/locations/put-away', 'POST /api/locations/put-away/all', 'POST /api/locations',
  'GET /api/locations/:id', 'PUT /api/locations/:id', 'DELETE /api/locations/:id',
  'GET /api/locations/:id/compartments', 'POST /api/locations/:id/shrink', 'POST /api/locations/:id/compartments',
  'PATCH /api/compartments/:id/reorder', 'PUT /api/locations/:id/compartments/:comp_id',
  'DELETE /api/locations/:id/compartments/:comp_id', 'PATCH /api/compartments/:id', 'DELETE /api/compartments/:id',
  'POST /api/locations/:id/recommend', 'POST /api/locations/:id/recommend-batch', 'POST /api/locations/:id/apply-all',
  'POST /api/locations/:id/resort', 'POST /api/locations/:id/resort/undo',
  'GET /api/planned-pockets', 'GET /api/planned-pockets/choices', 'PUT /api/planned-pockets',
  'POST /api/planned-pockets/:id/move', 'DELETE /api/planned-pockets/:id',
  'POST /api/binder-art', 'GET /api/binder-art/:id/image', 'GET /api/locations/:id/binder-art',
  'PUT /api/compartments/:id/binder-art', 'DELETE /api/compartments/:id/binder-art',

  'GET /api/stats', 'GET /api/stats/history', 'GET /api/stats/networth', 'GET /api/stats/games',
  'GET /api/stats/todo', 'GET /api/stats/waiting', 'GET /api/cards/:id/price-history',
  'GET /api/export', 'POST /api/export', 'POST /api/import', 'POST /api/import-container',

  'GET /api/sealed/catalog/search', 'GET /api/sealed/purchases', 'GET /api/sealed/purchases/:id',
  'POST /api/sealed/purchases/:id/refresh-value', 'POST /api/sealed/purchases', 'PUT /api/sealed/purchases/:id',
  'PUT /api/sealed/purchases/:id/source-unit', 'DELETE /api/sealed/purchases/:id', 'PUT /api/sealed/units/:id/open',
  'PUT /api/sealed/purchases/:id/open-all', 'GET /api/sealed/units/:id/cards', 'GET /api/sealed/units',
  'GET /api/sealed/stats', 'GET /api/sealed/templates/match', 'GET /api/sealed/templates', 'GET /api/sealed/templates/:id',

  'GET /api/sets', 'GET /api/sets/tcgplayer-unpublished',
  'GET /api/set-completion', 'GET /api/set-completion/started', 'GET /api/set-completion/sets', 'POST /api/set-completion/remove',

  'POST /api/decks/preview', 'POST /api/decks/:id/match', 'GET /api/decks', 'POST /api/decks', 'GET /api/decks/:id',
  'GET /api/decks/:id/locations', 'PUT /api/decks/:id', 'DELETE /api/decks/:id', 'POST /api/decks/:id/cards',
  'DELETE /api/decks/:id/cards/:card_id', 'POST /api/decks/:id/cards/:card_id/move',
  'PUT /api/decks/:id/cards/:card_id/commander', 'PUT /api/decks/:id/checkout', 'PUT /api/decks/:id/return',
  'POST /api/decks/:id/missing-list', 'POST /api/decks/:id/add-to-collection', 'GET /api/cards/:id/decks',
  'GET /api/lists', 'POST /api/lists', 'GET /api/lists/default', 'POST /api/lists/default/items',
  'DELETE /api/lists/default/items/:cardId', 'GET /api/lists/:id', 'PUT /api/lists/:id', 'DELETE /api/lists/:id',
  'POST /api/lists/:id/items', 'PUT /api/lists/:id/items/:itemId', 'DELETE /api/lists/:id/items/:itemId',
  'POST /api/lists/:id/items/:itemId/acquire',
  'GET /api/tags', 'POST /api/tags', 'PUT /api/tags/:id', 'DELETE /api/tags/:id',
  'GET /api/views', 'POST /api/views', 'PUT /api/views/:id', 'DELETE /api/views/:id',

  'GET /api/settings', 'GET /api/settings/version', 'GET /api/settings/pokemontcg-notice',
  'GET /api/custom-cards/sets', 'GET /api/custom-cards/:id', 'POST /api/custom-cards',
  'GET /api/precons', 'GET /api/precons/deck', 'GET /api/precons/worth', 'POST /api/precons/import',
  'GET /api/packs', 'GET /api/packs/cards', 'POST /api/packs/import',
];

// What works when the collection is not open to them any more: the ways out.
const WAYS_OUT = ['POST /api/auth/logout', 'GET /api/members', 'POST /api/members/switch', 'DELETE /api/members/helping/:id'];

function matcher(yes, no = [], areas = []) {
  // Not at the top: the phone app loads this file too and never asks.
  const router = require('express').Router();
  const say = (answer) => (req, res, next) => { req.answer = answer; next('router'); };
  for (const area of areas) router.use(area, say(false));
  for (const [list, answer] of [[no, false], [yes, true]]) {
    for (const entry of list) {
      const [method, path] = entry.split(' ');
      router[method.toLowerCase()](path, say(answer));
    }
  }
  return (method, url) => new Promise((resolve) => {
    const req = { method, url, baseUrl: '', params: {}, answer: false };
    // An address Express cannot read either ("%zz") comes back as an error.
    router(req, {}, (err) => resolve(!err && req.answer));
  });
}

let reach = null;
let wayOut = null;
const mayReach = (method, url) => (reach = reach || matcher(ALLOWED, REFUSED, REFUSED_AREAS))(method, url);
const isWayOut = (method, url) => (wayOut = wayOut || matcher(WAYS_OUT))(method, url);

module.exports = { ALLOWED, REFUSED, REFUSED_AREAS, WAYS_OUT, mayReach, isWayOut };
