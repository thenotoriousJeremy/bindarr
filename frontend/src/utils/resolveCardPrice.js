// Mirrors backend/src/utils/priceHelpers.js's resolveCardPrice. Card search
// results and scan results carry per-printing prices (price_normal,
// price_holofoil, price_reverse_holofoil) alongside a generic price_trend
// (whichever finish the TCG API happened to return first — usually Normal).
// Anywhere a specific printing is selected before the card is saved, use
// this so the displayed/recorded price matches that printing instead of
// silently showing a different finish's price.
export function resolveCardPrice(card, printing) {
  if (!card) return 0;
  // Owner-set or graded-provider value for this copy. See the backend twin.
  if (card.market_value > 0) return card.market_value;
  if (printing === 'Holofoil' && card.price_holofoil > 0) return card.price_holofoil;
  if (printing === 'Reverse Holofoil' && card.price_reverse_holofoil > 0) return card.price_reverse_holofoil;
  if (printing === 'Normal' && card.price_normal > 0) return card.price_normal;
  if (printing === '1st Edition' && card.price_1st_edition > 0) return card.price_1st_edition;
  if (printing === 'Etched' && card.price_etched > 0) return card.price_etched;
  if (printing === 'Etched' && card.price_holofoil > 0) return card.price_holofoil;
  return card.price_trend || 0;
}

// The market's price for a finish, whatever its owner says a copy of it is worth. On a
// copy `price_trend` is that worth; the server sends the market's price for the copy's
// own finish beside it (routes/collection/entries.js).
export function marketPrice(card, printing) {
  if (!card) return 0;
  if (card.market_price == null) return resolveCardPrice({ ...card, market_value: null }, printing);
  if (printing === card.printing) return card.market_price;
  return resolveCardPrice({ ...card, market_value: null, price_trend: card.market_price }, printing);
}
