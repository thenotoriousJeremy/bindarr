// The demo of the phone app: Bindarr on this device (../index.js), over a database of
// its own that starts with sample cards. For somebody who wants to look around before
// they have a server or cards of their own, and for the app stores' reviewers, who have
// neither. Everything in it works as it does in a real collection.
//
// The app keeps it in a file of its own (frontend/src/device/runtime.js), so it never
// meets the cards someone keeps on their phone, and deletes that file on leaving.
//
// The cards are real ones, as the providers gave them (cards.json: rows of card_cache),
// so their pages, prices and pictures go on working. The days on which they were added
// and the prices before today's are made up.
'use strict';

const db = require('../../db');
const { content, cardOfCopy, shelfCard, SHARED } = require('../../friends/cards');
const keys = require('../../friends/keys');
const messages = require('../../friends/messages');
const profile = require('../../friends/profile');
const CARDS = require('./cards.json');

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString().slice(0, 19).replace('T', ' ');

const byId = new Map(CARDS.map(card => [card.id, card]));
const P = (id) => `tcgdex-en-${id}`;
function named(name, game) {
  const card = CARDS.find(one => one.name === name && one.game === game);
  if (!card) throw new Error(`No sample card ${name}`);
  return card.id;
}
const M = (name) => named(name, 'mtg');
const L = (name) => named(name, 'lorcana');

// SQLite takes 999 values in one statement on older phones.
async function insert(table, columns, rows) {
  const size = Math.floor(900 / columns.length);
  for (let from = 0; from < rows.length; from += size) {
    const some = rows.slice(from, from + size);
    const marks = some.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    await db.run(`INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES ${marks}`, some.flat());
  }
}

async function addCards() {
  const columns = [...new Set(CARDS.flatMap(card => Object.keys(card)))];
  await insert('card_cache', columns, CARDS.map(card => columns.map(column => card[column] ?? null)));
  // Three months of prices, one a week, that end at today's.
  const history = [];
  CARDS.forEach((card, i) => {
    if (!card.price_trend) return;
    for (let week = 13; week >= 1; week--) {
      const share = 1 - week * 0.009 + Math.sin(i * 1.7 + week * 0.9) * 0.035;
      history.push([card.id, Math.max(0.01, Math.round(card.price_trend * share * 100) / 100), daysAgo(week * 7), card.price_currency]);
    }
  });
  await insert('price_history', ['card_id', 'price', 'recorded_at', 'currency'], history);
}

async function addPlace(userId, { name, type, game, pages, size, sort = 'custom' }) {
  const place = await db.run(
    `INSERT INTO locations (name, type, sort_order, game, user_id) VALUES (?, ?, ?, ?, ?)`, [name, type, sort, game, userId]
  );
  await insert('compartments', ['location_id', 'idx', 'capacity'], Array.from({ length: pages }, (_, i) => [place.lastID, i + 1, size]));
  const made = await db.all(`SELECT id, capacity FROM compartments WHERE location_id = ? ORDER BY idx`, [place.lastID]);
  let next = 0;
  // The next free pocket, page after page. Order in a page is slot * 1000 (utils/placement).
  const pocket = () => {
    const at = next++;
    return { location_id: place.lastID, compartment_id: made[Math.floor(at / size)].id, position: (at % size + 1) * 1000 };
  };
  return { id: place.lastID, pocket };
}

async function addCopy(userId, cardId, { place, days = 40, paid = 0.8, ...rest } = {}) {
  const card = byId.get(cardId);
  const row = {
    card_id: cardId, user_id: userId, game: card.game, quantity: 1, added_at: daysAgo(days),
    printing: card.price_normal == null && card.price_holofoil != null ? 'Holofoil' : 'Normal',
    purchase_price: paid == null ? null : Math.round(card.price_trend * paid * 100) / 100,
    ...(place ? place.pocket() : {}), ...rest,
  };
  const columns = Object.keys(row);
  const { lastID } = await db.run(
    `INSERT INTO collection (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row)
  );
  return lastID;
}

async function addCollection(userId) {
  const binder = await addPlace(userId, { name: '151 Binder', type: 'Binder', game: 'pokemon', pages: 10, size: 9 });
  const magic = await addPlace(userId, { name: 'Commander Staples', type: 'Binder', game: 'mtg', pages: 6, size: 9 });
  const lorcana = await addPlace(userId, { name: 'Lorcana Binder', type: 'Binder', game: 'lorcana', pages: 4, size: 9 });
  const box = await addPlace(userId, { name: 'Trainers and Bulk', type: 'Box', game: 'any', pages: 2, size: 100 });
  const slabs = await addPlace(userId, { name: 'Slabs', type: 'Graded Slab Box', game: 'any', pages: 1, size: 25 });

  const shown = ['199', '173', '200', '198', '166', '168', '170', '006', '005', '004', '150', '149', '130', '094', '143', '133'];
  for (const [i, number] of shown.entries()) {
    await addCopy(userId, P(`sv03.5-${number}`), { place: binder, days: 80 - i * 4, favorite: number === '199' || number === '173' ? 1 : 0 });
  }
  await addCopy(userId, P('sv03.5-205'), { place: slabs, days: 21, grader: 'PSA', grade: 10, market_value: 89, market_value_source: 'manual', market_value_at: daysAgo(3) });

  const staples = ['Atraxa, Praetors\' Voice', 'Doubling Season', 'Smothering Tithe', 'Rhystic Study', 'Cyclonic Rift', 'Birds of Paradise',
    'Sol Ring', 'Arcane Signet', 'Command Tower', 'Swords to Plowshares', 'Counterspell', 'Lightning Bolt', 'Cultivate', 'Eternal Witness', 'Llanowar Elves'];
  for (const [i, name] of staples.entries()) await addCopy(userId, M(name), { place: magic, days: 75 - i * 4, favorite: i === 0 ? 1 : 0 });

  for (const [i, name] of ['Elsa - Spirit of Winter', 'Mickey Mouse - Brave Little Tailor', 'Stitch - Rock Star', 'Maleficent - Monstrous Dragon',
    'Be Prepared', 'Belle - Strange but Special', 'Moana - Of Motunui'].entries()) {
    await addCopy(userId, L(name), { place: lorcana, days: 60 - i * 6 });
  }

  for (const [id, copies] of [['sv01-196', 4], ['sv01-181', 4], ['sv01-191', 3], ['sv02-172', 2], ['sv03-026', 3]]) {
    for (let n = 0; n < copies; n++) await addCopy(userId, P(id), { place: box, days: 33 });
  }
  for (const [name, copies] of [['Forest', 6], ['Island', 6], ['Plains', 6]]) {
    for (let n = 0; n < copies; n++) await addCopy(userId, M(name), { place: box, days: 30, paid: null });
  }
  // Doubles to trade, and a few that came in this week and are not put away yet.
  await addCopy(userId, P('sv03.5-006'), { days: 12, is_trade: 1, condition: 'Lightly Played' });
  await addCopy(userId, M('Lightning Bolt'), { days: 12, is_trade: 1 });
  await addCopy(userId, P('sv02-269'), { days: 2 });
  await addCopy(userId, P('sv03.5-143'), { days: 1 });
  await addCopy(userId, M('Path to Exile'), { days: 1 });
}

async function addDecks(userId) {
  const deck = async ({ cards, ...row }) => {
    const columns = Object.keys(row);
    const { lastID } = await db.run(
      `INSERT INTO decks (user_id, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`, [userId, ...Object.values(row)]
    );
    await insert('deck_cards', ['deck_id', 'card_id', 'quantity', 'is_commander'],
      cards.map(([id, quantity, commander]) => [lastID, id, quantity, commander ? 1 : 0]));
    return lastID;
  };
  await deck({
    name: 'Charizard ex', game: 'pokemon', format: 'Standard', category: 'Competitive', target_size: 60, accent_color: '#ef4444', cover_card_id: P('sv03.5-199'),
    description: 'Rush Charizard with Rare Candy. Still needs energy cards.',
    cards: [[P('sv03.5-006'), 2], [P('sv03.5-199'), 1], [P('sv03.5-004'), 1], [P('sv03-026'), 3], [P('sv03.5-005'), 2],
      [P('sv01-191'), 4], [P('sv01-196'), 4], [P('sv01-181'), 4], [P('sv02-172'), 2], [P('sv02-269'), 2]],
  });
  await deck({
    name: 'Atraxa Counters', game: 'mtg', format: 'Commander / EDH', category: 'Casual', target_size: 100, accent_color: '#22c55e', cover_card_id: M('Atraxa, Praetors\' Voice'),
    description: 'Every counter, twice.',
    cards: [[M('Atraxa, Praetors\' Voice'), 1, true], ...['Doubling Season', 'Smothering Tithe', 'Rhystic Study', 'Cyclonic Rift', 'Birds of Paradise', 'Sol Ring',
      'Arcane Signet', 'Command Tower', 'Swords to Plowshares', 'Counterspell', 'Cultivate', 'Eternal Witness', 'Llanowar Elves', 'Path to Exile'].map(name => [M(name), 1]),
    [M('Forest'), 8], [M('Island'), 7], [M('Plains'), 7]],
  });
}

async function addTheRest(userId) {
  // [card, how many, the most to pay for one]
  const want = (listId, items) => insert('card_list_items', ['list_id', 'card_id', 'quantity_wanted', 'price_max', 'price_max_currency'],
    items.map(([id, quantity, most = null]) => [listId, id, quantity, most, most && 'USD']));
  const list = async (name, kind, game, isDefault, items) => {
    const { lastID } = await db.run(`INSERT INTO card_lists (user_id, name, kind, game, is_default) VALUES (?, ?, ?, ?, ?)`, [userId, name, kind, game, isDefault]);
    await want(lastID, items);
  };
  const wishlist = await db.get(`SELECT id FROM card_lists WHERE user_id = ? AND is_default = 1`, [userId]);
  const wanted = [[P('sv08.5-161'), 1, 900], [L('Simba - Returned King'), 1, 200]];
  if (wishlist) await want(wishlist.id, wanted);
  else await list('Wishlist', 'wishlist', null, 1, wanted);
  await list('For the next card show', 'buylist', 'pokemon', 0, [[P('sv02-269'), 1], [P('sv01-191'), 1]]);

  for (const one of [
    { product_id: 503313, product_name: '151 Elite Trainer Box', set_name: 'SV: Scarlet & Violet 151', sealed_type: 'Elite Trainer Box', price: 49.99, value: 310, units: 2, packs: 9 },
  ]) {
    const { lastID } = await db.run(
      `INSERT INTO sealed_purchases (user_id, product_id, product_name, set_name, sealed_type, game, image_url, store, purchase_date, unit_price, quantity,
         expected_packs, market_value, market_value_source, market_value_at)
       VALUES (?, ?, ?, ?, ?, 'pokemon', ?, 'Card shop', ?, ?, ?, ?, ?, 'manual', ?)`,
      [userId, one.product_id, one.product_name, one.set_name, one.sealed_type,
        `https://tcgplayer-cdn.tcgplayer.com/product/${one.product_id}_in_1000x1000.jpg`, daysAgo(50).slice(0, 10), one.price, one.units,
        one.packs, one.value, daysAgo(2)]
    );
    for (let n = 0; n < one.units; n++) await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [lastID]);
  }

  await insert('notes', ['user_id', 'title', 'body', 'pinned', 'created_at', 'updated_at'], [
    [userId, 'Card show on Saturday', 'Bring the trade binder and the list of what is missing.', 1, daysAgo(3), daysAgo(3)],
    [userId, 'Sleeves', 'The 151 binder needs one more pack of nine-pocket pages.', 0, daysAgo(18), daysAgo(18)],
  ]);

  const { lastID: tag } = await db.run(`INSERT INTO tags (user_id, name, color) VALUES (?, 'Not for sale', '#eab308')`, [userId]);
  await db.run(`INSERT INTO collection_tags (collection_id, tag_id) SELECT id, ? FROM collection WHERE user_id = ? AND favorite = 1`, [tag, userId]);

  // A sale to somebody without Bindarr, for the Trades page.
  const { lastID: contact } = await db.run(`INSERT INTO external_contacts (user_id, name) VALUES (?, 'Card shop')`, [userId]);
  const sold = byId.get(P('sv03.5-150'));
  const { lastID: sale } = await db.run(
    `INSERT INTO external_transactions (user_id, contact_id, contact_name_snapshot, transaction_type, message, sale_total, created_at, completed_at)
     VALUES (?, ?, 'Card shop', 'sale', 'A double', ?, ?, ?)`, [userId, contact, sold.price_trend, daysAgo(9), daysAgo(9)]
  );
  await db.run(
    `INSERT INTO external_transaction_items (transaction_id, direction, item_type, quantity, purchase_cost, sale_price, item_snapshot)
     VALUES (?, 'given', 'card', 1, 1, ?, ?)`,
    [sale, sold.price_trend, JSON.stringify({
      card_id: sold.id, name: sold.name, set_name: sold.set_name, number: sold.number, rarity: sold.rarity, image_url: sold.image_url,
      game: 'pokemon', condition: 'Near Mint', printing: 'Holofoil', language: 'English',
    })]
  );
}

// Two friends who do not exist, with no address, so nothing is ever sent for them
// (friends/sync.js CALLABLE). What they "sent" goes in the way a friend's message does.
async function addFriends(userId) {
  await profile.turnOn(userId, 'You');
  const mine = await profile.profileOf(userId);
  const now = Date.now();
  const card = (id, printing) => {
    const row = byId.get(id);
    return cardOfCopy({ ...row, card_id: id, printing: printing || (row.price_normal == null ? 'Holofoil' : 'Normal') });
  };
  const post = (days, kind, ids) => {
    const { head, cards } = content(kind, ids.map(id => card(id)));
    return { k: 'post', id: keys.randomId(12), at: now - Math.round(days * DAY), ...head, cards };
  };
  // A page of a binder, shared with friends.
  const page = (days, name, ids) => ({
    k: 'post', id: keys.randomId(12), at: now - Math.round(days * DAY), kind: SHARED, note: 'All of these are for trade.', count: ids.length, distinct: ids.length,
    box: { name, type: 'Binder', columns: 3, pages: [{ i: 1, capacity: 9 }] },
    cards: ids.map((id, i) => shelfCard({
      ...byId.get(id), card_id: id, printing: 'Holofoil', condition: 'Near Mint', is_trade: 1, page: 1, position: (i + 1) * 1000,
    }, { place: true })),
  });
  // The one with the newest post last: news goes on top as it comes in.
  const people = [
    ['Sam', [
      post(1.3, 'added', [L('Simba - Returned King'), L('Belle - Strange but Special'), L('Elsa - Spirit of Winter')]),
      page(3, 'Trade binder', ['200', '198', '166', '170', '168', '205'].map(number => P(`sv03.5-${number}`))),
      post(6, 'received', [M('Rhystic Study')]),
    ]],
    ['Robin', [
      post(0.2, 'opened', [P('sv08.5-161'), P('sv03.5-133'), P('sv03.5-130')]),
      post(4, 'added', [M('Smothering Tithe'), M('Cyclonic Rift')]),
      { k: 'trade', id: keys.randomId(12), at: now - DAY, state: 'open', note: 'Would you swap these?', give: [card(P('sv02-269'))], want: [{ ...card(P('sv03.5-006')), condition: 'Lightly Played' }] },
    ]],
  ];
  for (const [name, items] of people) {
    const { publicKey } = keys.newKeys();
    await db.withTransaction(async () => {
      const { lastID } = await db.run(
        `INSERT INTO friend_links (user_id, public_key, status, name, news_from, direct_at, created_at) VALUES (?, ?, 'friends', ?, ?, ?, ?)`,
        [userId, publicKey, name, now - 2 * DAY, now - DAY / 24, now - 30 * DAY]
      );
      const link = await db.get(`SELECT * FROM friend_links WHERE id = ?`, [lastID]);
      await messages.applyItems(mine, link, items.sort((a, b) => a.at - b.at), now);
    });
  }
}

// Fills an empty database, once: `state` is ../index.js's deviceState.
async function fill(userId, state) {
  if (await state('demo_filled')) return;
  await db.withTransaction(async () => {
    // The starter binder and box every account gets: the demo has its own.
    await db.run(`DELETE FROM locations WHERE user_id = ?`, [userId]);
    await addCards();
    await addCollection(userId);
    await addDecks(userId);
    await addTheRest(userId);
    await state('demo_filled', Date.now());
  });
  // A demo without friends is still a demo.
  try {
    await addFriends(userId);
  } catch (err) {
    console.error('Demo friends failed:', err);
  }
}

module.exports = { fill };
