// Which currency a sealed product's amounts are in.
//
// What a person typed (what they paid, a value they entered) has no currency of
// its own: it is read in the display currency, as purchase prices are elsewhere.
// A value fetched from the TCGplayer catalogue (market_value_source 'tcgcsv') is
// US dollars, and is converted like any other marketplace price.
import { totalPrices } from './convertPrice.js';

export const marketValueCurrency = (purchase, displayCurrency) =>
  (purchase.market_value_source === 'tcgcsv' ? 'USD' : displayCurrency);

// The unopened units' value across purchases, by the Dashboard's rule
// (totalPrices): one total when every currency converts, else subtotals.
export const unopenedValue = (purchases, displayCurrency, fx) => totalPrices(
  purchases.map(p => ({
    amount: (p.market_value || 0) * (p.sealed_count || 0),
    currency: marketValueCurrency(p, displayCurrency),
  })),
  displayCurrency, fx
);
