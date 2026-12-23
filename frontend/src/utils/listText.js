// Client-side helpers for card lists (components/cards/ListPage.jsx). Owned and missing
// counts come from the server (backend/src/utils/listOwnership.js); these only
// filter, total and format what it sent.
import { setCode } from './languages.js';

// 'all' | 'missing' | 'owned'. "Owned" means the want is fully covered.
export function filterItems(items, filter) {
  if (filter === 'missing') return items.filter(i => i.missing > 0);
  if (filter === 'owned') return items.filter(i => i.missing === 0);
  return items;
}

// One line per item: `qty name [SET] number`, the shape ManaBox, Moxfield and
// TCGplayer's mass entry all read. `qty` is the copies still missing when
// `useMissing` is set (a shopping list), else the copies wanted. Items with
// nothing left to buy are skipped in missing mode.
export function listAsText(items, { useMissing = false } = {}) {
  return items
    .map(i => ({ i, qty: useMissing ? i.missing : i.quantity_wanted }))
    .filter(({ qty }) => qty > 0)
    .map(({ i, qty }) => {
      const card = i.card || {};
      const code = setCode(card);
      return [String(qty), card.name || i.card_id, code ? `[${code.toUpperCase()}]` : '', card.number || '']
        .filter(Boolean).join(' ');
    })
    .join('\n');
}

// The per-currency missing-value map as display rows, largest first. Never
// summed across currencies: there is no exchange rate in the app.
export const currencyTotals = (missingValue) => Object.entries(missingValue || {})
  .filter(([, amount]) => amount > 0)
  .map(([currency, amount]) => ({ currency, amount }))
  .sort((a, b) => b.amount - a.amount);

// Some of a list's items summed up, the way the server does it for all of them
// (backend/src/utils/listOwnership.js summarize).
export function summaryOf(items) {
  const cents = (n) => Math.round(n * 100) / 100;
  const sum = { items: items.length, complete: 0, wanted: 0, owned: 0, missing: 0, missing_value: {}, unpriced: 0 };
  for (const it of items) {
    sum.wanted += it.quantity_wanted;
    sum.owned += Math.min(it.owned, it.quantity_wanted);
    sum.missing += it.missing;
    if (it.missing === 0) sum.complete += 1;
    else if (it.missing_value == null) sum.unpriced += 1;
    else sum.missing_value[it.price_currency] = cents((sum.missing_value[it.price_currency] || 0) + it.missing_value);
  }
  return sum;
}

// A list's sums for the games shown now, from those the server gives of each game
// (GET /api/lists). A server that is older gives none of them, only the whole.
export function shownSummary({ summary, by_game: byGame }, isShown) {
  if (!byGame) return summary;
  const sum = summaryOf([]);
  for (const [game, part] of Object.entries(byGame)) {
    if (!isShown(game)) continue;
    for (const key of ['items', 'complete', 'wanted', 'owned', 'missing', 'unpriced']) sum[key] += part[key];
    for (const [currency, amount] of Object.entries(part.missing_value)) {
      sum.missing_value[currency] = Math.round(((sum.missing_value[currency] || 0) + amount) * 100) / 100;
    }
  }
  return sum;
}

// Whether a card costs no more now than the most it may. Both are what useFx's show()
// gives; prices that could not be brought into one currency are not compared.
export const inBudget = (now, most) => !!now && !!most && now.currency === most.currency && now.amount <= most.amount;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Non-secure contexts (a LAN install over http) have no clipboard API.
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
