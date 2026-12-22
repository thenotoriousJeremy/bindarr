// The search box on every page (frontend/src/components/finder/), answered from
// memory and the database as the user types (backend/src/finder/):
//
//   GET /api/find            ?game&q     the panel under the box; with no q, the newest sets
//   GET /api/find/every      ?games&q    the same for several games at once
//   GET /api/find/printings  ?game&name  the printings of one name (Magic)
//   GET /api/find/all        ?game&q     every result, a page at a time, for the results page
//   GET /api/find/elsewhere  ?q&games    how many cards the words find in other games
//
// Common to all but the last: lang (the card language to list), currency (the one
// amounts are typed in) and deep=1, which has the card source asked, in the
// background, for what this install does not know yet. No request here waits for a
// source: `asking` says 'open' when deep=1 would add something and 'running' while it
// is being fetched, and the client asks again.
'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const finder = require('../finder/answer');
const games = require('../utils/games');
const languages = require('../utils/languages');
const { parseCurrencyParam } = require('../utils/fx');

const router = express.Router();

const perUser = (windowMs, limit) => rateLimit({
  windowMs, limit, keyGenerator: (req) => `user:${req.user.id}`, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many searches. Please slow down and try again shortly.' },
});
// One request per pause in typing, answered here; and the ones that reach a source.
const typing = perUser(5 * 60 * 1000, 1500);
const asking = perUser(15 * 60 * 1000, 400);
router.use(typing, (req, res, next) => (req.query.deep === '1' ? asking(req, res, next) : next()));

const text = (v, most) => (typeof v === 'string' ? v.slice(0, most) : '');
const count = (v, fallback, most) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= 0 ? Math.min(n, most) : fallback; };
const oneOf = (v, list) => (list.includes(v) ? v : list[0]);

const gamesIn = (v) => [...new Set(text(v, 200).split(','))].filter(games.isGame);

// `game` is one game, `games` several; either way there has to be one.
const answer = (what, read) => async (req, res) => {
  const { query } = req;
  const asked = query.games ? gamesIn(query.games) : gamesIn(query.game);
  if (!asked.length) return res.status(400).json({ error: 'Invalid game' });
  try {
    res.json(await read({
      user: req.user, game: asked[0], q: text(query.q, 200), lang: languages.toCode(text(query.lang, 20) || 'en'),
      currency: parseCurrencyParam(query.currency), deep: query.deep === '1', query,
    }, asked));
  } catch (error) {
    console.error(`Search (${what}) failed for ${asked}:`, error);
    res.status(500).json({ error: 'The search failed' });
  }
};

const SORTS = ['best', 'new', 'cheap', 'dear', 'name', 'added'];

router.get('/', answer('typing', ({ query, ...ask }) => finder.find({
  ...ask, have: count(query.have, 3, 10), limit: count(query.limit, 8, 30), recent: text(query.recent, 600).split(',').filter(Boolean),
})));

router.get('/every', answer('every game', ({ query, game, ...ask }, asked) => finder.every({
  ...ask, games: asked, have: count(query.have, 2, 10), limit: count(query.limit, 3, 30),
})));

router.get('/printings', answer('printings', ({ query, ...ask }) => finder.printings({
  ...ask, name: text(query.name, 200), limit: count(query.limit, 8, 60), offset: count(query.offset, 0, 100000),
  sort: oneOf(query.sort, ['cheap', 'dear', 'new', 'old']),
})));

router.get('/all', answer('results', ({ query, ...ask }) => finder.page({
  ...ask, scope: oneOf(query.scope, ['all', 'mine', 'wanted']), sort: oneOf(query.sort, SORTS),
  limit: count(query.limit, 60, 120), offset: count(query.offset, 0, 100000),
})));

router.get('/elsewhere', async (req, res) => {
  const others = gamesIn(req.query.games);
  try {
    res.json({ games: await finder.elsewhere({ q: text(req.query.q, 200), others }) });
  } catch (error) {
    console.error('Search in other games failed:', error);
    res.status(500).json({ error: 'The search failed' });
  }
});

module.exports = router;
