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
  { friend: 1, ago: 22 * HOUR, kind: 'shared', cards: [16, 18, 17, 19, 10, 8, 12, 0, 14, 20], wants: [], box: 1, note: 'Finally laid out my favourites. What do you think?' },
  { friend: null, ago: DAY + 2 * HOUR, kind: 'added', cards: [7, 9, 3, 11, 5], wants: [], reactions: [{ name: 'Robin', reaction: 'fire' }, { name: 'Sam', reaction: 'fire' }, { name: 'Kim', reaction: 'wow' }] },
  { friend: 3, ago: 2 * DAY, kind: 'received', cards: [23], wants: [], reaction: 'heart' },
];

// Like a real post, it says nothing about an ordinary printing or an English card.
const cardOf = (row) => ({
  id: row.card_id, name: row.name, game: row.game, set: row.set_name, number: row.number, rarity: row.rarity, image: row.image_url,
  ...(row.printing !== 'Normal' && { printing: row.printing }), ...(row.language !== 'English' && { language: row.language }),
});

// A friend's binder, as a post or their shelf has it: one card in each pocket.
const BOXES = [{ id: 1, name: 'Favourites', type: 'Binder' }, { id: 2, name: 'Trade box', type: 'Box' }];
const boxOf = (id) => ({
  ...BOXES.find(box => box.id === id), stacking: false,
  pages: id === 1 ? [1, 2, 3].map(i => ({ i, capacity: 9 })) : [{ i: 1, capacity: 100 }],
});
const placed = (cards, id) => cards.map((card, i) => ({
  ...card, condition: 'Near Mint', p: id === 1 ? 1 + Math.floor(i / 9) : 1, pos: (id === 1 ? 1 + (i % 9) : 1 + i) * 1000,
}));
const onShelf = (row, i) => ({ ...cardOf(row), condition: i % 5 ? 'Near Mint' : 'Lightly Played', ...(i % 3 ? {} : { trade: true }), ...(i % 4 ? {} : { qty: 2 }) });

// What a friend shows, or the demo's own cards.
function shelfOf(ask, collection) {
  const rows = collection.filter(row => row.image_url).slice(0, 24).map(onShelf);
  if (ask.get('view') === 'shelves') return { opens: ['collection', 'trade', 'storage'], boxes: BOXES.map(box => ({ ...box, count: box.id === 1 ? 14 : 8 })) };
  if (ask.get('view') === 'box') {
    const id = Number(ask.get('box'));
    return { box: boxOf(id), cards: placed(rows.slice(0, id === 1 ? 14 : 8), id), next: null };
  }
  const q = (ask.get('q') || '').toLowerCase();
  const cards = rows.filter(card => (ask.get('of') !== 'trade' || card.trade) && (!ask.get('game') || card.game === ask.get('game')) && card.name.toLowerCase().includes(q));
  if (ask.get('sort') === 'name') cards.sort((a, b) => a.name.localeCompare(b.name));
  return { cards, next: null, total: cards.reduce((n, card) => n + (card.qty || 1), 0) };
}

const TRADES = [
  { friend: 2, mine: false, state: 'open', ago: 40 * MINUTE, give: [18], want: [20, 14], note: 'I can bring them on Friday.', news: true },
  { friend: 1, mine: true, state: 'accepted', ago: DAY, give: [9], want: [16], note: 'For my deck!', answer: 'Sure, I will post it tomorrow.' },
  { friend: 3, mine: true, state: 'declined', ago: 3 * DAY, give: [], want: [23], answer: 'Sorry, not that one.' },
];
const tradesOf = (collection, now) => TRADES.map((trade, index) => {
  const at = (places) => places.map(place => collection[place]).filter(Boolean).map(row => ({ ...cardOf(row), condition: 'Near Mint' }));
  const { ago, give, want, news = false, note = null, answer = null, ...rest } = trade;
  return {
    id: 10 - index, ...rest, name: PEOPLE.find(person => person.id === trade.friend).name, done: false, their_done: false,
    news: news && !tradesSeen, at: now - ago - HOUR, changed_at: now - ago, note, answer, give: at(give), want: at(want),
  };
});

function postOf(post, index, collection, now) {
  const at = (places) => places.map(place => collection[place]).filter(Boolean).map(cardOf);
  const cards = post.box ? placed(at(post.cards), post.box) : at(post.cards);
  return {
    id: 100 - index, at: now - post.ago, mine: post.friend === null, friend: post.friend,
    name: PEOPLE.find(person => person.id === post.friend)?.name || null, unread: !!post.unread && !seen,
    kind: post.kind, count: cards.length, distinct: cards.length, cards, wants: at(post.wants), reaction: post.reaction || null, reactions: post.reactions || [],
    ...(post.box && { box: boxOf(post.box), note: post.note }),
  };
}

const overview = (now) => ({
  mode: 'on', address: 'https://demo.example',
  profile: { enabled: true, closed: false, name: 'demo', picture: null, listed: true, open_here: true, games: null, share_trades: true, ask_over: 100, ask_currency: 'USD', carries: false, opens: ['trade'] },
  friends: PEOPLE.map(({ id, name, here = false, address = null, carries = false, last }) => ({
    id, name, own_name: name, nickname: null, status: 'friends', here, muted: false, since: now - 60 * DAY,
    ...(here ? {} : { address, carries, problem: null, last: now - last, by_mail: null }),
  })),
  waiting: [], invites: 0, follow: { name: 'Jeremy', picture: null, offered: false, following: null, last: null, problem: false },
});

let tradesSeen = false;
let seen = false;   // forgotten on reload, like everything done in the demo

// Kim's reaction to the demo's own post is new, like Robin's and Sam's posts.
const newlyReacted = (posts) => (seen ? [] : posts.filter(post => post.mine).map(post => ({ ...post, reactions: post.reactions.slice(-1) })));
const summary = (posts) => ({
  mode: 'on', on: true, unread: posts.filter(post => post.unread).length, requests: 0, held: 0, reactions: newlyReacted(posts).length, trades: tradesSeen ? 0 : TRADES.filter(trade => trade.news).length,
});

// { body, status } for a request under /api/friends.
export function friendsAnswer(method, url, collection = [], now = Date.now()) {
  const [path, query = ''] = url.split('?');
  const say = (body, status = 200) => ({ body, status });
  const what = path.slice('/api/friends'.length);
  const posts = POSTS.map((post, index) => postOf(post, index, collection, now));
  if (method === 'GET') {
    if (what === '') return say(overview(now));
    if (/^(\/people\/\d+)?\/shelf$/.test(what)) return say(shelfOf(new URLSearchParams(query), collection));
    if (what === '/trades') return say({ trades: tradesOf(collection, now) });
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
  if (what === '/trades/seen') {
    tradesSeen = true;
    return say(summary(posts));
  }
  if (/^\/posts\/\d+\/(reaction|hide)$/.test(what)) return say({ success: true });
  return say({ error: 'This is a demo: nothing you change is saved.' }, 403);
}
