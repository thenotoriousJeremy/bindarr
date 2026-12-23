// The pure half of recording a sale (components/SellCopiesDialog.jsx and the
// outside-deals form in components/transfers): reading what was typed, splitting a
// total the way the server will, and adding up what a sale fetched against what
// the copies cost. The server's own rules are backend/src/routes/externalTransfers.js
// (readSalePricing) and backend/src/utils/sales.js.
//
// Sale prices, like prices paid, are what the owner typed in their display
// currency; nothing here converts them.

const MAX_AMOUNT = 1e9;
const cents = (amount) => Math.round(Number(amount) * 100);

// A typed amount: a number from 0 to a billion, kept to the cent. A comma is read
// as the decimal point ("12,50" is 12.50), since that is how much of the world
// types one. Anything else, an empty box included, is null.
export function readAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value <= MAX_AMOUNT ? cents(value) / 100 : null;
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n <= MAX_AMOUNT ? cents(n) / 100 : null;
}

// A total split across copies by weight (what each is worth), as the server splits
// a sale_total (backend/src/utils/splitPrice.js): whole cents, each share rounded
// down and the cents left over handed to the shares that lost most to the rounding
// (the later one on a tie), so the parts add up to the total exactly. Without any
// weight, an even split.
export function splitTotal(weights, total) {
  const n = weights.length;
  if (n === 0) return [];
  const pot = Math.abs(cents(total));
  const values = weights.map(w => (Number(w) > 0 ? Number(w) : 0));
  const sum = values.reduce((s, w) => s + w, 0);
  const used = sum > 0 ? values : values.map(() => 1);
  const usedSum = sum > 0 ? sum : n;
  const exact = used.map(w => (pot * w) / usedSum);
  const shares = exact.map(e => Math.floor(e));
  let left = pot - shares.reduce((s, c) => s + c, 0);
  const order = exact.map((e, i) => ({ i, rest: e - shares[i] })).sort((a, b) => b.rest - a.rest || b.i - a.i);
  for (let k = 0; left > 0; k = (k + 1) % n, left--) shares[order[k].i]++;
  return shares.map(c => c / 100);
}

// What a sale adds up to, from its lines: [{ price, cost, copies }], each line's
// price and cost for one copy (cost null when no price was paid). A copy with no
// price paid counts its whole sale price as gain, and is counted in unknownCost so
// the screen can say so. A line with no price yet counts as nothing. `total`, when
// the sale is priced by one, is what it fetched whatever the lines' prices say.
export function saleTotals(lines, total = null) {
  let proceeds = 0;
  let cost = 0;
  let copies = 0;
  let unknownCost = 0;
  for (const line of lines || []) {
    const count = Number(line.copies) || 1;
    copies += count;
    proceeds += cents(line.price || 0) * count;
    if (line.cost == null || line.cost === '') unknownCost += count;
    else cost += cents(line.cost) * count;
  }
  if (total != null) proceeds = cents(total);
  return { copies, proceeds: proceeds / 100, cost: cost / 100, gain: (proceeds - cost) / 100, unknownCost };
}

// How far ahead the copies with a price paid come out, and how many those are: lines as
// above, each with its price. The others say nothing about it.
export function gainOnPaid(lines) {
  let gain = 0;
  let copies = 0;
  for (const line of lines) {
    if (line.cost == null || line.cost === '' || line.price == null) continue;
    const count = Number(line.copies) || 1;
    copies += count;
    gain += (cents(line.price) - cents(line.cost)) * count;
  }
  return { gain: gain / 100, copies };
}

// The request that records a sale (POST /api/transfers/external). `items` are the
// copies sold as { type, id, quantity }; with `pricing` 'each', `prices` holds the
// text typed for each, by `${type}:${id}`, and with 'total', `total` the one for the
// sale. The buyer is a saved contact (contactId), else a name typed for the sale,
// else nobody; `soldOn` the day it was made, when that was not today. Null while a price it needs is missing or not an amount.
export function saleRequest({ items, pricing, total, prices = {}, contactId = null, buyerName = '', message = '', soldOn = '' }) {
  if (!items || items.length === 0) return null;
  const given = [];
  for (const item of items) {
    const entry = { type: item.type, id: item.id, quantity: item.type === 'card' ? Number(item.quantity) || 1 : 1 };
    if (pricing === 'each') {
      const price = readAmount(prices[`${item.type}:${item.id}`]);
      if (price == null) return null;
      entry.sale_price = price;
    }
    given.push(entry);
  }
  const body = { transaction_type: 'sale', given_items: given };
  if (pricing !== 'each') {
    const saleTotal = readAmount(total);
    if (saleTotal == null) return null;
    body.sale_total = saleTotal;
  }
  const name = String(buyerName || '').trim();
  if (contactId != null && contactId !== '') body.contact_id = Number(contactId);
  else if (name) body.contact_name = name;
  const note = String(message || '').trim();
  if (note) body.message = note;
  if (soldOn) body.sold_on = soldOn;
  return body;
}

// A gain as the screen shows it: a sign, then the amount (`format` puts the
// currency on it). Zero has no sign.
export function signedAmount(amount, format) {
  const n = Number(amount) || 0;
  if (n === 0) return format(0);
  return `${n > 0 ? '+' : '−'}${format(Math.abs(n))}`;
}
