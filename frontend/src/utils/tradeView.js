// What an offer comes to, for the Trades page (components/transfers): its two sides from
// the viewer's end, what each is worth and who would come out ahead. Pure.
import { conditionLabel, printingLabel } from './cardOptions.js';
import { roundMoney, totalPrices } from './convertPrice.js';
import { marketValueCurrency } from './sealedValue.js';
import { formatCount, joinNames } from './translate.js';
import { gradeText, sameUser } from './transferView.js';

// An offer keeps a line for every copy. The same copies of one thing make one line here;
// `apart(item)` names what else keeps two of them apart.
export function foldItems(items, apart = () => '') {
  const byWhat = new Map();
  for (const item of items || []) {
    const what = item.item_snapshot || {};
    const thing = item.source_collection_id != null ? `card:${item.source_collection_id}`
      : item.item_type === 'sealed'
        ? `sealed:${what.product_id || ''}:${what.product_name}`
        : ['gone', what.card_id, what.printing, what.condition, what.language, what.grader, what.grade].join(':');
    const key = `${thing}|${apart(item)}`;
    const copies = Number(item.quantity) || 1;
    const known = byWhat.get(key);
    if (known) known.quantity += copies;
    else byWhat.set(key, { ...item, quantity: copies });
  }
  return [...byWhat.values()];
}

// { give, get }: what leaves the viewer and what comes to them.
export function sidesOf(offer, me) {
  const items = offer?.items || [];
  return {
    give: foldItems(items.filter(item => sameUser(item.from_user_id, me))),
    get: foldItems(items.filter(item => !sameUser(item.from_user_id, me))),
  };
}

export const nameOf = (item) => {
  const what = item?.item_snapshot || item || {};
  return what.name || what.printed_name || what.product_name || what.card_id || null;
};
// The names on a side, each once: "Mew", "3× Charizard ex" for three of them.
export function namesOf(items, t) {
  const copies = new Map();
  for (const item of items) {
    const name = nameOf(item) || t('transfer.unknownItem');
    copies.set(name, (copies.get(name) || 0) + (Number(item.quantity) || 1));
  }
  return [...copies].map(([item, count]) => (count > 1 ? t('transfer.quantityTimes', { count, item }) : item));
}

// A few names, and that there are more.
export const some = (names, t) => (names.length > 3
  ? t('home.andMore', { names: names.slice(0, 2).join(', '), n: formatCount(names.length - 2) })
  : joinNames(names));

// Which copy it is, in words: the set and number, finish, grade or condition, language.
export function itemDetails(t, item) {
  const what = item.item_snapshot || item;
  const facts = (item.item_type || item.type) === 'sealed'
    ? [what.sealed_type, what.origin_product_name && t('transfer.fromProduct', { product: what.origin_product_name })]
    : [
      what.set_name, what.number && `#${what.number}`,
      what.printing && what.printing !== 'Normal' && printingLabel(t, what.printing, what.game),
      gradeText(what) || (what.condition && conditionLabel(t, what.condition)),
      what.language && what.language !== 'English' && what.language,
    ];
  return facts.filter(Boolean);
}

// What one of a line is worth: { amount, currency }, or null when nobody knows. A line of
// an offer has the server's `value` (routes/transfers.js), one still being chosen the price
// its copy has in the collection, and a sealed product the value on its purchase.
export function worthOf(item, displayCurrency) {
  const what = item.item_snapshot || item;
  const [amount, currency] = 'value' in item ? [item.value, item.value_currency]
    : (item.item_type || item.type) === 'sealed' ? [what.market_value, marketValueCurrency(what, displayCurrency)]
      : [what.price_trend, what.price_currency];
  return Number(amount) > 0 ? { amount: Number(amount), currency: currency || 'USD' } : null;
}

const side = (lines, currency, fx) => {
  const worths = lines.map(line => ({ worth: worthOf(line, currency), copies: Number(line.quantity) || 1 }));
  const known = worths.filter(line => line.worth);
  const sum = totalPrices(known.map(({ worth, copies }) => ({ amount: worth.amount * copies, currency: worth.currency })), currency, fx);
  return { total: known.length ? sum.total : 0, currency: known.length ? sum.currency : currency, missing: worths.length - known.length };
};

// Both sides added up in `currency`: { give, get, missing, ahead }. `missing` counts the
// lines without a price. `ahead` is what the viewer would be ahead by (less than nothing:
// behind), and null when it cannot be said: a price is missing, or there is no rate.
export function weigh({ give, get }, currency, fx) {
  const [out, back] = [side(give, currency, fx), side(get, currency, fx)];
  // A side with nothing on it is nothing in any currency.
  const comparable = out.total != null && back.total != null && (out.currency === back.currency || !give.length || !get.length);
  const missing = out.missing + back.missing;
  const unit = give.length ? out.currency : back.currency;
  return { give: out, get: back, missing, currency: unit, ahead: comparable && !missing ? roundMoney(back.total - out.total, unit) : null };
}

// Where the mark of the balance stands, 0 (you only give) to 100 (you only get).
export function balanceAt({ give, get }) {
  const all = (give.total || 0) + (get.total || 0);
  return all > 0 ? Math.round(((get.total || 0) / all) * 100) : 50;
}

// Whose turn it is: every open offer and every trade written down that waits for a yes,
// newest first. { you, them }, each { kind: 'offer' | 'past', at, item }.
export function openTrades({ incoming, outgoing }, pastTrades, me) {
  const past = pastTrades.filter(trade => trade.status === 'pending_confirmation');
  const list = (offers, records) => [
    ...offers.map(item => ({ kind: 'offer', at: item.updated_at || item.created_at || '', item })),
    ...records.map(item => ({ kind: 'past', at: item.created_at || '', item })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return {
    you: list(incoming, past.filter(trade => !sameUser(trade.creator_id, me))),
    them: list(outgoing, past.filter(trade => sameUser(trade.creator_id, me))),
  };
}

// The page's sub-view: null | finished | sales | new | { offer: id } (utils/routes.js).
export function tradesPage(param) {
  const offer = /^offers\/(\d+)$/.exec(param || '');
  return offer ? { page: 'offer', id: Number(offer[1]) } : { page: param || 'open', id: null };
}

// The start of this year where the reader is.
export const yearStart = (now = new Date()) => new Date(now.getFullYear(), 0, 1).toISOString();
