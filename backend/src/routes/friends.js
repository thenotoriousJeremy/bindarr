// The friends feed, for the account that is signed in: its own settings, its friends,
// and what they posted. How it works is in docs/friends.md; the code is backend/src/friends.
//
// The phone runs these routes too. There, "this server" is one person's own device, and
// every friend is somewhere else.
const express = require('express');
const composer = require('../friends/composer');
const feed = require('../friends/feed');
const mail = require('../friends/mail');
const pictures = require('../friends/pictures');
const people = require('../friends/people');
const profiles = require('../friends/profile');
const shelf = require('../friends/shelf');
const { share } = require('../friends/share');
const trading = require('../friends/trading');
const { mine, visit } = require('../friends/visit');
const sync = require('../friends/sync');
const { mode, ownAddress } = require('../friends/address');
const { cleanName, cleanText } = require('../friends/cards');
const { membersMeet, nameOf } = require('../friends/members');
const follow = require('../friends/follow');
const { changed, ownLink } = require('../friends/links');
const { answersAt } = require('../friends/transport');
const { refreshWants } = require('../friends/wants');
const { requireAdmin, friendCallLimiter } = require('../middleware/auth');
const db = require('../db');
const { isGame } = require('../utils/games');
const { TransferError, respondError } = require('../utils/transferAssets');

const router = express.Router();
const { Refused } = people;

// One shape for every route below: what it returns is the answer, a Refused is said in
// its own words, and anything else is ours to look into.
const route = (work) => async (req, res) => {
  try {
    const answer = await work(req);
    res.json(answer === undefined ? { success: true } : answer);
  } catch (error) {
    if (error instanceof Refused) {
      const { message, status, code, params } = error;
      return res.status(status).json({ error: message, ...(code ? { code } : {}), ...(params ? { params } : {}) });
    }
    // Recording a trade moves copies by the rules every deal has.
    if (error instanceof TransferError) return respondError(res, error);
    console.error(`friends: ${req.method} ${req.path} failed:`, error);
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};

// The same for what puts something of one's own before others (people.agreedOn).
const agreed = (work) => route(async (req) => {
  await people.agreedOn(req.user.id);
  return work(req);
});

const idOf = (raw) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new Refused('Not found', 404);
  return id;
};

// Like trades, not for API keys: a key is handed to other software, which has no
// business adding friends or telling them things.
router.use((req, res, next) => {
  if (!req.user.via_api_key) return next();
  return res.status(403).json({ error: "Friends doesn't work with an API key. Log in instead.", code: 'api_key_refused' });
});

// FRIENDS=off: the operator does not want it here. Only these two answer, to say so.
router.use((req, res, next) => {
  if (mode() !== 'off' || (req.method === 'GET' && ['/', '/summary'].includes(req.path))) return next();
  return res.status(403).json({ error: 'Friends is off on this server', code: 'friends_off_here' });
});

const settingsOf = (profile) => ({
  enabled: !!profile.enabled, closed: !!profile.closed, name: profile.name, picture: profile.picture, listed: !!profile.listed, open_here: !!profile.open_here, by_server: !!profile.by_server, terms: !!profile.terms_at, games: profiles.gamesOf(profile),
  share_trades: !!profile.share_trades, ask_over: profile.ask_over, ask_currency: profile.ask_currency, carries: !!profile.carries,
  opens: shelf.opensOf(profile),
});

async function overview(userId) {
  if (mode() === 'off') return { mode: 'off', profile: null };
  const profile = await profiles.profileOf(userId);
  const address = await ownAddress();
  if (!profile || !profile.enabled) {
    // Off, or just arrived with a backup: how many friends are waiting for it to be on.
    const known = profile && await db.get(`SELECT COUNT(*) AS n FROM friend_links WHERE user_id = ? AND status = 'friends'`, [userId]);
    return { mode: mode(), address, profile: profile ? settingsOf(profile) : null, known: known ? known.n : 0, follow: await follow.state(userId) };
  }
  await composer.compose(userId);   // cards added a moment ago are waiting to be posted too
  const [friends, waiting, invites] = [
    await people.listFor(userId),
    await composer.waiting(userId),
    await db.get(`SELECT COUNT(*) AS open FROM friend_invites WHERE user_id = ? AND expires_at > ?`, [userId, Date.now()]),
  ];
  return {
    mode: mode(), address, members: await membersMeet(), profile: settingsOf(profile), friends, waiting, invites: invites.open, follow: await follow.state(userId),
    ...(profile.carries ? { holding: await mail.holding(userId) } : {}),
  };
}

router.get('/', route((req) => overview(req.user.id)));

// Whether to show the tab, and the number on it. Asked often, so it answers without
// starting anything.
const summary = async (userId) => (mode() === 'off' ? { mode: 'off', on: false } : { mode: mode(), ...(await feed.summary(userId)) });
router.get('/summary', route((req) => summary(req.user.id)));

// --- Settings -------------------------------------------------------------------

const flag = (value) => (value ? 1 : 0);

function checkedSettings(body) {
  const changes = {};
  if (body.name !== undefined) {
    people.decent(body.name);
    changes.name = cleanName(body.name);
    if (!changes.name) throw new Refused('Enter a name for your friends to see', 400, 'friend_name_needed');
  }
  for (const key of ['listed', 'open_here', 'share_trades', 'carries']) if (body[key] !== undefined) changes[key] = flag(body[key]);
  if (body.games !== undefined) {
    if (body.games !== null && (!Array.isArray(body.games) || !body.games.every(isGame))) throw new Refused("That's not a list of games");
    changes.games = body.games && JSON.stringify([...new Set(body.games)]);
  }
  if (body.opens !== undefined) {
    if (!Array.isArray(body.opens) || !body.opens.every(what => shelf.OPENS.includes(what))) throw new Refused("That's not something you can share");
    changes.opens = JSON.stringify([...new Set(body.opens)]);
  }
  if (body.ask_over !== undefined) {
    const amount = body.ask_over === null ? null : Number(body.ask_over);
    if (amount !== null && !(amount >= 0 && amount < 1e9)) throw new Refused("That's not an amount");
    changes.ask_over = amount;
  }
  if (body.ask_currency !== undefined) {
    if (!/^[A-Z]{3}$/.test(String(body.ask_currency))) throw new Refused("That's not a currency");
    changes.ask_currency = body.ask_currency;
  }
  return changes;
}

router.put('/profile', route(async (req) => {
  const body = req.body || {};
  const userId = req.user.id;
  const changes = checkedSettings(body);
  const before = await profiles.profileOf(userId);
  const on = !!(before && before.enabled);
  const hasAgreed = body.terms === true || !!(before && before.terms_at);
  // Turning it on, a name and what friends may look at are all things others get to see.
  if (!hasAgreed && ((body.enabled === true && !on) || changes.name !== undefined || changes.opens !== undefined)) {
    if (before || body.enabled === true) throw new Refused("Agree to the terms first. If you don't see them on the feed, update the app.", 409, 'friends_terms');
  }
  if (body.terms === true && on && !before.terms_at) await composer.compose(userId);   // what was added so far is not posted
  if (body.enabled === true && !on) {
    const name = changes.name || (before && before.name) || nameOf(req.user.username);
    await profiles.turnOn(userId, name);
  } else if (body.closed === false) {
    await profiles.reopen(userId);
  } else if (body.enabled !== false && !before) {
    throw new Refused('Turn on Friends first', 409, 'friends_off');
  }
  if (body.terms === true) await profiles.agree(userId);
  // Whatever was chosen, its owner knows about it now, and it is theirs to decide.
  await profiles.save(userId, { ...changes, by_server: 0 });
  if (body.enabled === false) await profiles.close(userId);
  if (body.enabled !== undefined || body.closed !== undefined) changed(userId);
  return overview(userId);
}));

// The picture friends see next to the name. Friends elsewhere get it with the next call.
router.put('/picture', agreed(async (req) => {
  const image = pictures.clean((req.body || {}).image);
  if (!image) throw new Refused("That picture can't be used. It has to be a small square JPEG.", 400);
  await pictures.set(req.user.id, image);
  return overview(req.user.id);
}));
router.delete('/picture', route(async (req) => {
  await pictures.set(req.user.id, null);
  return overview(req.user.id);
}));

// Any picture, by the id that whatever shows it was given (friends/pictures.js).
router.get('/pictures/:id', route(async (req) => {
  const image = await pictures.imageOf(req.params.id);
  if (!image) throw new Refused('Not found', 404);
  return { image };
}));

// "Use this one": there is a newer copy of this account, and its friends follow that.
router.post('/take-over', route(async (req) => {
  await people.profileOn(req.user.id);
  await profiles.takeOver(req.user.id);
}));

// Whether this server's address works, as seen from this server. A "no" is not proof:
// some routers do not let a machine reach itself by its public address.
router.post('/check-address', friendCallLimiter, route(async () => {
  const address = await ownAddress();
  return { address, ...(address ? await answersAt(address) : { answers: false, problem: null }) };
}));

// --- Friends --------------------------------------------------------------------

router.get('/directory', route(async (req) => {
  await people.profileOn(req.user.id);
  return people.directory(req.user.id);
}));

router.post('/invites', agreed((req) => people.invite(req.user.id)));
router.delete('/invites', route(async (req) => { await people.cancelInvites(req.user.id); }));

// A friend code, or somebody on this server by their id (GET /directory).
router.post('/people', friendCallLimiter, agreed(async (req) => {
  const { code, user_id: userId } = req.body || {};
  const link = userId !== undefined ? await people.ask(req.user.id, idOf(userId)) : await people.useCode(req.user.id, code);
  return people.shown(link);
}));

router.post('/people/:id/accept', agreed(async (req) => people.shown(await people.accept(req.user.id, idOf(req.params.id)))));
router.post('/people/:id/block', route((req) => people.block(req.user.id, idOf(req.params.id))));

router.post('/people/:id/report', route((req) => feed.reportPerson(req.user.id, idOf(req.params.id), cleanText((req.body || {}).reason, 500))));

router.post('/people/:id/call', friendCallLimiter, route(async (req) => {
  const link = await ownLink(req.user.id, idOf(req.params.id));
  if (!link || !sync.callNow(link.id)) {
    throw new Refused("There's no address for this friend", 409, 'friend_no_address');
  }
}));

router.put('/people/:id', route(async (req) => {
  const { nickname, muted, fresh } = req.body || {};
  return people.shown(await people.edit(req.user.id, idOf(req.params.id), { nickname, muted, fresh }));
}));

router.delete('/people/:id', route((req) => people.remove(req.user.id, idOf(req.params.id))));

// Seeing what Jeremy, who makes Bindarr, posts: one way, from a public file.
router.post('/follow', friendCallLimiter, route(async (req) => {
  await people.profileOn(req.user.id);
  if (!follow.available()) throw new Refused('Following is off on this server', 403);
  await follow.follow(req.user.id);
  return follow.state(req.user.id);
}));
// The page has shown the button once, and does not again.
router.post('/follow/offered', route(async (req) => { await follow.offered(req.user.id); }));
router.delete('/follow', route((req) => follow.unfollow(req.user.id)));

// Looking at what a friend has opened to friends, or at one's own the same way. In a query
// string: { view: 'shelves' | 'cards' | 'box', of, q, game, sort, box, from }.
router.get('/people/:id/shelf', route((req) => visit(req.user.id, idOf(req.params.id), req.query)));
router.get('/shelf', route((req) => mine(req.user.id, req.query)));

// --- The feed -------------------------------------------------------------------

router.get('/feed', route(async (req) => {
  const userId = req.user.id;
  await people.profileOn(userId);
  const { filter, friend, before } = req.query;
  // Opening the feed is when it has to be right: post what is due, and compare it with
  // the wishlist as it is now. Further pages are read as they are.
  if (!before) {
    await composer.compose(userId);
    await refreshWants(userId);
  }
  return feed.page(userId, { filter, friend: friend ? idOf(friend) : null, before });
}));

// What the page was made with: its `newest` post, its `newest_reaction`, or both.
router.post('/seen', route(async (req) => {
  const { up_to: upTo, reacted_to: reactedTo } = req.body || {};
  await feed.markSeen(req.user.id, upTo && idOf(upTo), reactedTo && idOf(reactedTo));
  return summary(req.user.id);
}));

// Clearing: what this account posted, off its friends' feeds too, and what it was sent.
router.delete('/posts', route((req) => composer.removeAll(req.user.id)));
router.delete('/feed', route(async (req) => { await feed.clear(req.user.id); }));

// A container, posted by hand.
router.post('/shares', route((req) => share(req.user.id, idOf((req.body || {}).location_id), (req.body || {}).note)));

const postGone = () => new Refused('That post was deleted', 404, 'friend_post_gone');

router.get('/posts/:id', route(async (req) => {
  const post = await feed.open(req.user.id, idOf(req.params.id));
  if (!post) throw postGone();
  return post;
}));

router.delete('/posts/:id', route(async (req) => {
  if (!(await composer.remove(req.user.id, idOf(req.params.id)))) throw postGone();
}));

router.post('/posts/:id/approve', agreed(async (req) => {
  if (!(await composer.approve(req.user.id, idOf(req.params.id)))) {
    throw new Refused("Those cards aren't in your collection anymore", 404, 'friend_cards_gone');
  }
}));

router.put('/posts/:id/reaction', agreed((req) => feed.react(req.user.id, idOf(req.params.id), (req.body || {}).reaction ?? null)));
router.post('/posts/:id/hide', route((req) => feed.hide(req.user.id, idOf(req.params.id))));
router.post('/posts/:id/report', route((req) => feed.report(req.user.id, idOf(req.params.id), cleanText((req.body || {}).reason, 500))));

// The sitting still going on: post it now, or not at all.
router.post('/draft/post', agreed(async (req) => { await composer.compose(req.user.id, { finish: true }); }));
router.delete('/draft', route(async (req) => { await composer.discardSitting(req.user.id); }));

// --- Trades ---------------------------------------------------------------------

router.get('/trades', route((req) => trading.list(req.user.id, req.query.finished)));
router.post('/trades', route(async (req) => {
  const { friend, give, want, note, instead_of: insteadOf } = req.body || {};
  await trading.offer(req.user.id, idOf(friend), { give, want, note, insteadOf: insteadOf ? idOf(insteadOf) : null });
}));
router.delete('/trades', route(async (req) => { await trading.clear(req.user.id); }));
router.post('/trades/seen', route(async (req) => {
  await trading.markSeen(req.user.id, idOf((req.body || {}).up_to));
  return summary(req.user.id);
}));
router.post('/trades/:id/answer', route((req) => trading.answer(req.user.id, idOf(req.params.id), (req.body || {}).yes === true, (req.body || {}).note)));
router.post('/trades/:id/cancel', route((req) => trading.cancel(req.user.id, idOf(req.params.id))));
router.post('/trades/:id/complete', route((req) => trading.complete(req.user, idOf(req.params.id), (req.body || {}).move === true)));
router.post('/trades/:id/report', route((req) => trading.report(req.user.id, idOf(req.params.id), cleanText((req.body || {}).reason, 500))));

// --- For the admins -------------------------------------------------------------

router.delete('/reports/:id/post', requireAdmin, route(async (req) => {
  const post = await feed.reportedPost(idOf(req.params.id));
  if (!post || !(await composer.remove(post.user_id, post.id))) throw new Refused('That post was deleted', 404, 'friend_post_gone');
}));
router.get('/reports', requireAdmin, route(() => feed.reports()));
router.delete('/reports/:id', requireAdmin, route(async (req) => {
  if (!(await feed.dropReport(idOf(req.params.id)))) throw new Refused('Not found', 404);
}));

module.exports = router;
