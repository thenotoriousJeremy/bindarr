// The terms before anything of one's own is shown to others (friends/people.js agreedOn), and
// words that are refused, over the routes the page uses.
// Run: `node test/friendsterms.test.js`
const assert = require('assert');
const express = require('express');
const http = require('http');
const net = require('./friendsNet');
const { user, card, add, reads } = net;

async function main() {
  const it = await net.server('terms', { address: null });
  const router = require('../src/routes/friends');   // of the server loaded last
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: Number(req.headers['x-user']), username: 'someone', role: req.headers['x-role'] || 'member' }; next(); });
  app.use('/f', router);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const as = (id, role = 'member') => async (method, path, body, status = 200) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/f${path}`, {
      method, headers: { 'x-user': String(id), 'x-role': role, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const answer = await res.json();
    assert.strictEqual(res.status, status, `${method} ${path}: ${JSON.stringify(answer)}`);
    return answer;
  };
  try {
    const [annId, benId] = [await user(it, 'ann'), await user(it, 'ben')];
    const [ann, ben] = [as(annId), as(benId)];

    // Turning it on takes the terms, and the answer says whether they were agreed to.
    assert.strictEqual((await ann('PUT', '/profile', { enabled: true, name: 'Ann' }, 409)).code, 'friends_terms');
    assert.strictEqual(await it.profile.profileOf(annId), undefined, 'nothing was turned on');
    assert.strictEqual((await ann('PUT', '/profile', { enabled: true, name: 'fuck' , terms: true }, 400)).code, 'friend_words');
    assert.strictEqual((await ann('PUT', '/profile', { enabled: true, name: 'Ann', terms: true })).profile.terms, true);

    // On because the server's is: it can be read and turned off, and nothing goes out.
    await it.profile.turnOn(benId, 'ben', { byServer: true });
    assert.strictEqual((await ben('GET', '')).profile.terms, false);
    await ben('GET', '/feed');
    const image = require('./jpeg')('ben');
    for (const [method, path, body] of [
      ['PUT', '/picture', { image }], ['POST', '/invites'], ['POST', '/people', { user_id: annId }], ['POST', '/shares', { location_id: 1 }],
      ['POST', '/trades', { friend: 1, give: [{ id: 'x', name: 'X' }], want: [] }], ['POST', '/draft/post'], ['PUT', '/posts/1/reaction', { reaction: 'heart' }],
      ['PUT', '/profile', { name: 'Benny' }], ['PUT', '/profile', { opens: ['collection'] }],
    ]) assert.strictEqual((await ben(method, path, body, 409)).code, 'friends_terms', `${method} ${path}`);

    // Somebody may add him all the same, and sees nothing of his.
    await ann('POST', '/people', { user_id: benId });
    await it.db.run(`UPDATE friend_profiles SET opens = '["collection"]' WHERE user_id = ?`, [benId]);
    await add(it, benId, await card(it, 'Early'));
    await it.composer.compose(benId, { finish: true });
    assert.deepStrictEqual(await reads(it, annId), []);
    const [friend] = (await ann('GET', '')).friends;
    assert.deepStrictEqual((await ann('GET', `/people/${friend.id}/shelf?view=shelves`)).opens, []);

    assert.deepStrictEqual((await ann('GET', `/people/${friend.id}/shelf?view=shelves`)).boxes, []);

    // Added a moment before he agrees, and not read yet: still not posted.
    await add(it, benId, await card(it, 'Just before'));
    assert.strictEqual((await ben('PUT', '/profile', { terms: true })).profile.terms, true);
    await add(it, benId, await card(it, 'After'));
    await ben('POST', '/draft/post');
    assert.deepStrictEqual(await reads(it, annId), ['ben added 1: After']);
    assert.deepStrictEqual((await ann('GET', `/people/${friend.id}/shelf?view=shelves`)).opens, ['collection']);

    // Reports: a post here can be deleted by an admin, and a person reported without one.
    const boss = as(await user(it, 'boss'), 'admin');
    const [post] = (await ann('GET', '/feed')).posts;
    await ann('POST', `/posts/${post.id}/report`, { reason: 'the post' });
    await ann('POST', `/people/${friend.id}/report`, { reason: 'the picture' });
    await ann('POST', '/people/999/report', {}, 404);
    await ann('POST', `/people/${friend.id}/report`, { reason: 'the picture' });
    const all = await boss('GET', '/reports');
    assert.strictEqual(all.length, 2, 'a person once');
    const [person, about] = all;
    assert.strictEqual(person.friend_username, 'ben');
    assert.deepStrictEqual([person.reason, person.post, person.can_delete], ['the picture', null, false]);
    assert.deepStrictEqual([about.reason, about.can_delete], ['the post', true]);
    await ann('DELETE', `/reports/${about.id}/post`, undefined, 403);
    await boss('DELETE', `/reports/${person.id}/post`, undefined, 404);
    await boss('DELETE', `/reports/${about.id}/post`);
    assert.deepStrictEqual((await ben('GET', '/feed')).posts.filter(p => p.mine), []);
    assert.strictEqual((await boss('GET', '/reports')).find(r => r.id === about.id).can_delete, false);

    // A name only its owner reads is not looked at.
    await ann('PUT', `/people/${friend.id}`, { nickname: 'fuck' });
    assert.strictEqual((await ann('GET', '')).friends[0].name, 'fuck');
    await ann('PUT', `/people/${friend.id}`, { nickname: '' });

    // A post left open from before there were terms goes when they are agreed to.
    await add(it, benId, await card(it, 'Left open'));
    await it.composer.compose(benId);
    await it.db.run(`UPDATE friend_profiles SET terms_at = NULL WHERE user_id = ?`, [benId]);
    await ben('PUT', '/profile', { terms: true });
    assert.strictEqual((await it.db.get(`SELECT COUNT(*) AS n FROM friend_posts WHERE user_id = ? AND state = 'open'`, [benId])).n, 0);

    // Words.
    assert.strictEqual((await ben('PUT', '/profile', { name: 'fuck you' }, 400)).code, 'friend_words');
    const wanted = await it.db.get(`SELECT card_id FROM collection WHERE user_id = ? LIMIT 1`, [benId]);
    const offer = { friend: friend.id, give: [], want: [{ id: wanted.card_id, name: 'After' }] };
    assert.strictEqual((await ann('POST', '/trades', { ...offer, note: 'fuck' }, 400)).code, 'friend_words');
    await ann('POST', '/trades', { ...offer, note: 'please' });
    const [trade] = (await ben('GET', '/trades')).trades;
    assert.strictEqual((await ben('POST', `/trades/${trade.id}/answer`, { yes: false, note: 'fuck off' }, 400)).code, 'friend_words');
    await ben('POST', `/trades/${trade.id}/answer`, { yes: false });
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
}

net.run('friendsterms', [main]);
