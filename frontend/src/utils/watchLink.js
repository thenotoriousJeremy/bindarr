// What the Apple Watch app shows of the collection (ios/App/BindarrWatch). The watch
// has no login and asks no server: the phone app reads its own numbers and hands over
// one small snapshot, with amounts and counts already written the way the app writes
// them. ios/App/App/WatchLink.swift passes it on.
//
// Only the iPhone app has the plugin. Everywhere else watchAvailable() is false.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { fetchJson } from './request.js';
import { priceText } from './formatPrice.js';
import { gameLabel } from './games.js';
import { changeSince, readTimeline } from './valueTimeline.js';

const WatchLink = registerPlugin('WatchLink');

// WatchConnectivity refuses a big message, and nobody scrolls further on a wrist.
export const WISHLIST_MAX = 100;

export function watchAvailable() {
  try {
    return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('WatchLink');
  } catch {
    return false;
  }
}

// A change of less than a cent is none, as on Home.
function changeOf(timeline, currency) {
  const price = timeline?.change?.price;
  if (!currency || !timeline?.recordedSince || price == null || Math.abs(price) < 0.01) return null;
  return { text: priceText(Math.abs(price), currency), up: price > 0 };
}

// The cards still to get. Ones at or under their max price come first: those are the
// ones to buy.
function wantedCards(items, show) {
  return items.filter(item => item.missing > 0).map((item) => {
    const { card } = item;
    const price = card.price_trend > 0 ? show(card.price_trend, card.price_currency) : null;
    const most = item.price_max > 0 ? show(item.price_max, item.price_max_currency) : null;
    return {
      id: String(item.id),
      name: card.printed_name || card.name,
      need: item.missing,
      // Only what the watch can fetch by itself: a picture on the server wants a login.
      image: /^https:\/\//.test(card.image_url || '') ? card.image_url : null,
      about: [card.number && `#${card.number}`, card.set_name].filter(Boolean).join(' · '),
      price: price?.text ?? null,
      max: most?.text ?? null,
      good: !!price && !!most && price.currency === most.currency && price.amount <= most.amount,
    };
  }).sort((a, b) => b.good - a.good).slice(0, WISHLIST_MAX);
}

// `answers` are the server's: `games` (/api/stats/games), `history`
// (/api/stats/history?detail=1) and `list` (the default wishlist, or null). `show` is
// useFx's, `t` useT's.
export function watchSnapshot({ games, history, list }, { show, t, now = new Date() }) {
  const { currency } = games;
  const timeline = readTimeline(history);
  const cards = games.games.reduce((sum, one) => sum + one.cards, 0);
  const total = games.games.reduce((sum, one) => sum + (one.value || 0), 0);
  // Prices recorded for only part of the 30 days are not a change over 30 days.
  const whole = timeline && !changeSince(timeline);
  return {
    version: 1,
    at: now.toISOString(),
    cards,
    cardsText: t('cards.nCards', { count: cards }),
    // No currency: the cards are in several and there are no rates to add them with.
    value: currency && total > 0 ? priceText(total, currency) : null,
    change: whole ? changeOf(timeline, currency) : null,
    line: (timeline?.points || []).map(point => point.value).filter(Number.isFinite),
    games: games.games.map(one => ({
      id: one.game,
      name: gameLabel(one.game, true),
      cardsText: t('cards.nCards', { count: one.cards }),
      value: currency && one.value > 0 ? priceText(one.value, currency) : null,
    })),
    wishlist: wantedCards(list?.items || [], show),
  };
}

async function readAnswers({ currency, games, signal }) {
  const which = `currency=${currency}&games=${games.join()}`;
  const read = (url) => fetchJson(url, { signal }).then(({ data }) => data);
  const [byGame, history, wishlist] = await Promise.all([
    read(`/api/stats/games?${which}`),
    read(`/api/stats/history?detail=1&period=30d&${which}`),
    read('/api/lists/default'),
  ]);
  const list = wishlist?.list ? await read(`/api/lists/${wishlist.list.id}`) : null;
  return { games: byGame, history, list };
}

// Read the numbers and hand them over. Reads nothing for the many who have no watch, or
// not this app on it.
export async function sendToWatch({ currency, games, show, t, signal }, plugin = WatchLink) {
  const { installed } = await plugin.status();
  if (!installed || signal?.aborted) return false;
  const answers = await readAnswers({ currency, games, signal });
  if (signal?.aborted) return false;
  await plugin.send({ snapshot: JSON.stringify(watchSnapshot(answers, { show, t })) });
  return true;
}

// Calls back when a watch is paired or gets the app, or the opposite. Returns how to stop.
export function onWatchChange(fn, plugin = WatchLink) {
  const listening = plugin.addListener('watchChange', fn);
  return () => { listening.then(one => one.remove()); };
}

// Logged out: the watch forgets the collection too.
export const clearWatch = (plugin = WatchLink) => plugin.clear();
