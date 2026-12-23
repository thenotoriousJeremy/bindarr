// What each notification channel is sent: one message, four wire formats.
//
// A message is { type, level, title, body, data }:
//   type   the event ('price_moves', 'backup_failed', 'test', ...)
//   level  'info' | 'warning' | 'failure'
//   title  one line
//   body   plain text, newline-separated
//   data   the structured event, for the generic webhook only
//
// Pure functions, so test/notify.test.js can hold each format to the shape its
// receiver documents without a network.

const CHANNEL_TYPES = ['discord', 'ntfy', 'webhook', 'apprise'];

// Card names, friends' names and notes are other people's words. In an embed Discord
// would turn "[Accept here](https://…)" in one of them into a link that looks like ours.
const plain = (s) => String(s == null ? '' : s).replace(/[\\*_~`|<>[\]]/g, '\\$&');

const clip = (s, n) => {
  const str = String(s == null ? '' : s);
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
};

// Discord embed colours, matching the app's accents closely enough to read.
const DISCORD_COLOR = { info: 0x3b82f6, warning: 0xf59e0b, failure: 0xef4444 };

// https://discord.com/developers/docs/resources/webhook#execute-webhook
// Embed limits: title 256, description 4096.
function discord(message) {
  return {
    username: 'Bindarr',
    embeds: [{
      title: clip(plain(message.title), 256),
      description: clip(plain(message.body), 4096),
      color: DISCORD_COLOR[message.level] || DISCORD_COLOR.info,
      timestamp: new Date().toISOString(),
    }],
    // A card named "@everyone" must not ping a whole server.
    allowed_mentions: { parse: [] },
  };
}

// https://docs.ntfy.sh/publish/#publish-as-json — POSTed to the server ROOT, with
// the topic in the body.
const NTFY_PRIORITY = { info: 3, warning: 4, failure: 5 };
const NTFY_TAGS = { info: ['chart_with_upwards_trend'], warning: ['warning'], failure: ['rotating_light'] };
const NTFY_TYPE_TAGS = {
  test: ['white_check_mark'], wishlist_target: ['dart'], wishlist_friend: ['dart'],
  trade_request: ['handshake'], trade_update: ['handshake'], friend_request: ['wave'], friend_added: ['wave'],
};
function ntfy(message, channel) {
  return {
    topic: channel.topic,
    title: clip(message.title, 250),
    message: clip(message.body, 4000),
    priority: NTFY_PRIORITY[message.level] || 3,
    tags: NTFY_TYPE_TAGS[message.type] || NTFY_TAGS[message.level] || [],
  };
}

// https://github.com/caronc/apprise-api#stateful-solution — POST /notify/{KEY}
// (or the stateless /notify with urls configured server-side).
function apprise(message) {
  return {
    title: clip(message.title, 250),
    body: clip(message.body, 10000),
    type: message.level === 'failure' ? 'failure' : message.level === 'warning' ? 'warning' : 'info',
    format: 'text',
  };
}

// Our own documented shape, for anything else (Home Assistant, n8n, a script).
function webhook(message) {
  return {
    source: 'bindarr',
    event: message.type,
    level: message.level,
    title: message.title,
    message: message.body,
    data: message.data || {},
    sent_at: new Date().toISOString(),
  };
}

const BUILDERS = { discord, ntfy, apprise, webhook };

// The URL to POST to. ntfy's JSON publish goes to the server root whatever path
// the user typed for the server; the others use the stored URL as-is.
function targetUrl(channel) {
  if (channel.type === 'ntfy') {
    const u = new URL(channel.url);
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}/`;
  }
  return channel.url;
}

// { url, body, headers } for one channel. The token travels as a bearer header —
// ntfy's access tokens and most webhook receivers take it that way.
function buildRequest(channel, message) {
  const build = BUILDERS[channel.type];
  if (!build) throw new Error(`unknown channel type ${channel.type}`);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Bindarr' };
  if (channel.token && (channel.type === 'ntfy' || channel.type === 'webhook' || channel.type === 'apprise')) {
    headers.Authorization = `Bearer ${channel.token}`;
  }
  return { url: targetUrl(channel), body: build(message, channel), headers };
}

// Money for a message body. Not the app's locale-aware formatter (that lives in
// the frontend): a notification has no viewer locale, so it says the currency.
function money(amount, currency) {
  const n = Number(amount);
  const sym = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' }[currency];
  const fixed = n.toFixed(currency === 'JPY' ? 0 : 2);
  return sym ? `${sym}${fixed}` : `${fixed} ${currency || ''}`.trim();
}

// The price-move digest: one message per user per sweep, not one per card, so a
// market-wide move does not become fifty pings (and fifty Discord rate-limit hits).
const MAX_LINES = 20;
function priceMovesMessage(moves) {
  const ups = moves.filter(m => m.new_price > m.old_price).length;
  const lines = moves.slice(0, MAX_LINES).map(m => {
    const pct = m.old_price > 0 ? ((m.new_price - m.old_price) / m.old_price) * 100 : 0;
    const arrow = m.new_price > m.old_price ? '▲' : '▼';
    const where = m.source === 'wishlist' ? ' (wishlist)' : '';
    const set = m.set_name ? ` · ${m.set_name}` : '';
    return `${arrow} ${m.name}${set}${where}: ${money(m.old_price, m.currency)} → ${money(m.new_price, m.currency)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`;
  });
  if (moves.length > MAX_LINES) lines.push(`…and ${moves.length - MAX_LINES} more`);
  return {
    type: 'price_moves',
    level: 'info',
    title: moves.length === 1
      ? `Price move: ${moves[0].name}`
      : `${moves.length} price moves (${ups} up, ${moves.length - ups} down)`,
    body: lines.join('\n'),
    data: { moves },
  };
}

const listed = (lines) => (lines.length > MAX_LINES
  ? [...lines.slice(0, MAX_LINES), `…and ${lines.length - MAX_LINES} more`] : lines).join('\n');
const withSet = (name, set) => (set ? `${name} · ${set}` : name);

// Wanted cards that now cost no more than the most their owner would pay. One message
// per user per sweep, like the price moves.
function targetsMessage(hits) {
  return {
    type: 'wishlist_target',
    level: 'info',
    title: hits.length === 1 ? `${hits[0].name} is down to your price` : `${hits.length} cards are down to your price`,
    body: listed(hits.map(h => `${withSet(h.name, h.set_name)}: ${money(h.price, h.currency)} (you'd pay up to ${money(h.price_max, h.price_max_currency)})`)),
    data: { cards: hits },
  };
}

// A friend's post with cards from the reader's wishlist. `more`: there may be others,
// since a post remembers only so many matches (friends/wants.js).
function wantedPostMessage(friend, cards, more = false) {
  return {
    type: 'wishlist_friend',
    level: 'info',
    title: cards.length === 1 ? `${friend} posted a card on your wishlist` : `${friend} posted ${cards.length}${more ? ' or more' : ''} cards on your wishlist`,
    body: listed(cards.map(c => withSet(c.printed || c.name, c.set))),
    data: { friend, cards: cards.map(c => ({ card_id: c.id, name: c.printed || c.name, set_name: c.set || null, game: c.game || null })) },
  };
}

// What the other side of a trade did. The first four wait for an answer.
const TRADE_EVENTS = {
  offered: { ask: true, title: n => `${n} wants to trade with you` },
  gift: { ask: true, title: n => `${n} wants to give you something` },
  countered: { ask: true, title: n => `${n} made you a counteroffer` },
  recorded: { ask: true, title: n => `${n} recorded a trade with you`, body: 'Confirm it in Bindarr if it is right.' },
  accepted: { title: n => `${n} accepted your offer` },
  declined: { title: n => `${n} declined your offer` },
  cancelled: { title: n => `${n} called off your trade` },
  swapped: { title: n => `${n} marked your trade as swapped` },
  confirmed: { title: n => `${n} confirmed the trade you recorded` },
  disputed: { title: n => `${n} declined the trade you recorded` },
};
const cardLine = (cards) => {
  const names = cards.slice(0, MAX_LINES).map(c => (c.qty > 1 ? `${c.qty}× ${c.name}` : c.name));
  return names.join(', ') + (cards.length > MAX_LINES ? `, and ${cards.length - MAX_LINES} more` : '');
};

// `get` and `give` are from the side of whoever is told: [{ name, qty }].
function tradeMessage({ event, name, get = [], give = [], note = null }) {
  const what = TRADE_EVENTS[event];
  if (!what) return null;
  const said = clip(String(note || '').replace(/\s+/g, ' ').trim(), 300);
  const lines = [
    get.length && `You get: ${cardLine(get)}`, give.length && `You give: ${cardLine(give)}`,
    said && `They wrote: ${said}`, what.body,
  ].filter(Boolean);
  return {
    type: what.ask ? 'trade_request' : 'trade_update',
    level: 'info',
    title: what.title(name),
    body: lines.join('\n') || 'Open Trades in Bindarr to see it.',
    data: { event, from: name, get, give, note: said || null },
  };
}

function friendMessage(event, name) {
  return event === 'request'
    ? { type: 'friend_request', level: 'info', title: `${name} wants to be friends`, body: 'Open Friends in Bindarr to answer.', data: { from: name } }
    : { type: 'friend_added', level: 'info', title: `You and ${name} are friends now`, body: 'Their posts are under Friends in Bindarr.', data: { from: name } };
}

// Admin events: a failed sweep, backup or catalog build.
function adminMessage(event) {
  const error = clip(event.error || 'unknown error', 500);
  if (event.type === 'price_sweep_failed') {
    return { type: event.type, level: 'failure', title: `Price sweep failed: ${event.source}`, body: error, data: { source: event.source, error } };
  }
  if (event.type === 'backup_failed') {
    return { type: event.type, level: 'failure', title: 'Backup failed', body: error, data: { error } };
  }
  if (event.type === 'catalog_build_failed') {
    const which = [event.game, event.lang].filter(Boolean).join('/');
    return { type: event.type, level: 'failure', title: `Scan catalog build failed: ${which}`, body: error, data: { game: event.game, lang: event.lang, error } };
  }
  if (event.type === 'pokemontcg_closed') {
    return {
      type: event.type, level: 'warning', title: 'pokemontcg.io has closed',
      body: 'Bindarr switched Pokémon card data to TCGdex by itself. Your cards keep their old numbers until you migrate them in People and server.',
      data: {},
    };
  }
  return null;
}

function testMessage() {
  return {
    type: 'test',
    level: 'info',
    title: 'Bindarr test notification',
    body: 'If you can read this, this channel works.',
    data: {},
  };
}

module.exports = {
  CHANNEL_TYPES, buildRequest, targetUrl, priceMovesMessage, targetsMessage, wantedPostMessage, tradeMessage, friendMessage,
  adminMessage, testMessage, money,
};
