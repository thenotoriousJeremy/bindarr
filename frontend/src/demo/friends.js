// The demo's Friends page: made-up people and posts, with the cards of the demo collection.
// The times are relative to now, or a demo built in spring would look abandoned by autumn.
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const PEOPLE = [
  { id: 1, name: 'Robin', address: 'https://cards.robin.example', carries: true, last: 4 * MINUTE },
  { id: 2, name: 'Sam', here: true },
  { id: 3, name: 'Kim', address: null, last: 3 * HOUR },
];

// Which cards of the collection (by their place in it) each post is about, best first like
// a real one. 2, 4 and 6 are left out: there is no picture at their address.
const POSTS = [
  { friend: 1, ago: 25 * MINUTE, kind: 'added', cards: [16, 18, 17, 19, 10, 8, 12, 0], wants: [18], unread: true },
  { friend: 2, ago: 5 * HOUR, kind: 'opened', cards: [20, 14, 22], wants: [], unread: true },
  { friend: null, ago: DAY + 2 * HOUR, kind: 'added', cards: [7, 9, 3, 11, 5], wants: [], reactions: [{ name: 'Robin', reaction: 'fire' }, { name: 'Sam', reaction: 'fire' }, { name: 'Kim', reaction: 'wow' }] },
  { friend: 3, ago: 2 * DAY, kind: 'received', cards: [23], wants: [], reaction: 'heart' },
];

// Like a real post, it says nothing about an ordinary printing or an English card.
const cardOf = (row) => ({
  id: row.card_id, name: row.name, game: row.game, set: row.set_name, number: row.number, rarity: row.rarity, image: row.image_url,
  ...(row.printing !== 'Normal' && { printing: row.printing }), ...(row.language !== 'English' && { language: row.language }),
});

function postOf(post, index, collection, now) {
  const at = (places) => places.map(place => collection[place]).filter(Boolean).map(cardOf);
  const cards = at(post.cards);
  return {
    id: 100 - index, at: now - post.ago, mine: post.friend === null, friend: post.friend,
    name: PEOPLE.find(person => person.id === post.friend)?.name || null, unread: !!post.unread && !seen,
    kind: post.kind, count: cards.length, distinct: cards.length, cards, wants: at(post.wants), reaction: post.reaction || null, reactions: post.reactions || [],
  };
}

const overview = (now) => ({
  mode: 'on', address: 'https://demo.example',
  profile: { enabled: true, name: 'demo', listed: true, games: null, share_trades: true, ask_over: 100, ask_currency: 'USD', carries: false },
  friends: PEOPLE.map(({ id, name, here = false, address = null, carries = false, last }) => ({
    id, name, own_name: name, nickname: null, status: 'friends', here, muted: false, since: now - 60 * DAY,
    ...(here ? {} : { address, carries, problem: null, last: now - last, by_mail: null }),
  })),
  waiting: [], invites: 0,
});

let seen = false;   // forgotten on reload, like everything done in the demo

// Kim's reaction to the demo's own post is new, like Robin's and Sam's posts.
const newlyReacted = (posts) => (seen ? [] : posts.filter(post => post.mine).map(post => ({ ...post, reactions: post.reactions.slice(-1) })));
const summary = (posts) => ({
  mode: 'on', on: true, unread: posts.filter(post => post.unread).length, requests: 0, held: 0, reactions: newlyReacted(posts).length,
});

// { body, status } for a request under /api/friends.
export function friendsAnswer(method, path, collection = [], now = Date.now()) {
  const say = (body, status = 200) => ({ body, status });
  const what = path.slice('/api/friends'.length);
  const posts = POSTS.map((post, index) => postOf(post, index, collection, now));
  if (method === 'GET') {
    if (what === '') return say(overview(now));
    if (what === '/summary') return say(summary(posts));
    if (what === '/feed') {
      const shown = posts.map(post => ({ ...post, cards: post.cards.slice(0, 6) }));
      const reacted = newlyReacted(shown);
      return say({ posts: shown, next: null, newest: posts[0].id, reacted, newest_reaction: reacted.length ? now : null });
    }
    const post = posts.find(other => what === `/posts/${other.id}`);
    if (post) {
      const wanted = new Set(post.wants.map(card => card.id));
      return say({ ...post, held: false, cards: post.cards.map(card => (wanted.has(card.id) ? { ...card, wanted: true } : card)) });
    }
    if (what === '/directory' || what === '/reports') return say([]);
  }
  if (what === '/seen') {
    seen = true;
    return say(summary([]));
  }
  if (/^\/posts\/\d+\/(reaction|hide)$/.test(what)) return say({ success: true });
  return say({ error: 'This is a demo: nothing you change is saved.' }, 403);
}
