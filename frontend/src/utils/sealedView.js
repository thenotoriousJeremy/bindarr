// What the Sealed pages work out from the purchases they read, free of React so it can be
// checked with node:test.
import { convertPrice, totalPrices } from './convertPrice.js';
import { marketValueCurrency, unopenedValue } from './sealedValue.js';

export const NO_FILTERS = Object.freeze({ search: '', type: '', status: '', expansions: [] });

export const filterCount = ({ type, status, expansions }) => (type ? 1 : 0) + (status ? 1 : 0) + (expansions.length ? 1 : 0);

export function filterPurchases(purchases, { search, type, status, expansions }) {
  const query = search.trim().toLocaleLowerCase();
  return purchases.filter((p) => {
    // Who it came from, a member or somebody outside Bindarr, is findable by name.
    const text = [
      p.product_name, p.set_name, p.sealed_type, p.store, p.notes, p.contents_note, ...(p.expansions || []),
      p.acquired_transfer_partner, p.acquired_external_contact,
    ].filter(Boolean).join(' ').toLocaleLowerCase();
    if (query && !text.includes(query)) return false;
    if (type && p.sealed_type !== type) return false;
    if (status === 'sealed' && !(p.sealed_count > 0)) return false;
    if (status === 'opened' && !(p.opened_count > 0)) return false;
    return !expansions.length || expansions.some(e => (p.expansions || []).includes(e));
  });
}

// What one is worth now, and what the sealed ones have gained on what was paid for them.
// Each is null when it is not known: no value is neither nothing nor a loss, and a value
// in another currency is only compared where there is a rate.
export function nowAndGain(purchase, currency, fx) {
  if (purchase.market_value == null) return { now: null, gain: null };
  const now = { amount: Number(purchase.market_value), currency: marketValueCurrency(purchase, currency) };
  const converted = convertPrice(now.amount, now.currency, currency, fx);
  const sealed = purchase.sealed_count || 0;
  const gain = converted == null || purchase.unit_price == null || !sealed
    ? null
    : Math.round((converted - Number(purchase.unit_price)) * sealed * 100) / 100;
  return { now, gain };
}

// What the list comes to. `unvalued` counts the sealed units nobody has a value for.
export function sealedTotals(purchases, currency, fx) {
  const sum = (rows, amount) => rows.reduce((total, p) => total + amount(p), 0);
  const own = purchases.filter(p => p.is_owner && p.unit_price != null);
  const sealed = sum(purchases, p => p.sealed_count || 0);
  const unvalued = sum(purchases.filter(p => p.market_value == null), p => p.sealed_count || 0);
  return {
    sealed,
    opened: sum(purchases, p => p.opened_count || 0),
    unvalued,
    value: unvalued < sealed ? unopenedValue(purchases.filter(p => p.market_value != null), currency, fx) : null,
    paidSealed: sum(own, p => Number(p.unit_price) * (p.sealed_count || 0)),
    paidAll: sum(own, p => Number(p.unit_price) * p.quantity),
  };
}

// What came out of an opened unit is worth today, and how far that is ahead of what the
// unit cost. `values` is the server's [{ currency, amount }].
export function openedWorth(values, unitPrice, currency, fx) {
  if (!values?.length) return { worth: null, gain: null };
  const worth = totalPrices(values, currency, fx);
  const gain = worth.total == null || worth.currency !== currency || unitPrice == null
    ? null
    : Math.round((worth.total - Number(unitPrice)) * 100) / 100;
  return { worth, gain };
}

export const canOpen = (unit) => !!unit.can_toggle && !unit.opened_at;

// The one "Open one" opens: one claimed already before one still open to anybody.
export const unitToOpen = (units) => units.find(u => canOpen(u) && u.claimed_by_me) || units.find(canOpen) || null;

// A day as the app shows it: '2026-10-03' or a time the database wrote, in the reader's
// words, with the year only when it is not this one.
export function dayText(value, locale, now = new Date()) {
  if (!value) return '';
  const text = String(value);
  const date = new Date(/^\d{4}-\d\d-\d\d$/.test(text) ? `${text}T00:00:00` : /Z|[+-]\d\d:\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return text;
  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }).format(date);
}

// Your own unit (bought or claimed by you), which can be sold or offered in a trade.
export const isMine = (unit, purchase) => (unit.claimed_by_user_id == null ? !!purchase.is_owner : !!unit.claimed_by_me);

// What the buyer was shown of another member's list of contents when they saved the
// purchase, which is what opening one adds. Null when the list is their own or an admin's.
export function seenParts(purchase) {
  if (!purchase?.recipe_seen) return null;
  try {
    const parts = JSON.parse(purchase.recipe_seen);
    return Array.isArray(parts) ? parts : null;
  } catch { return null; }
}
