// Where a copy's own value comes from when its owner fetches it in the card popup
// (POST /api/collection/:id/market-value/fetch): one service per account, chosen
// in Settings and stored as users.graded_price_provider, each with its own key on
// the account. For the backend (routes/auth.js, the fetch route) and the frontend
// (Settings, the card popup) alike, so both read a stored choice the same way.
//
// Either one is a button the owner presses, one request on their own key. Neither
// free tier could keep a whole collection priced (100 credits a day, 1,000 calls
// a month), so neither is a collection-wide price source.

export const GRADED_PRICE_PROVIDERS = Object.freeze({
  // eBay sales per grade (backend/src/gradedPrices.js). Slabs only.
  pokemonpricetracker: Object.freeze({
    name: 'PokemonPriceTracker',
    url: 'https://www.pokemonpricetracker.com',
    keyField: 'graded_price_api_key',
    pricesRaw: false,
  }),
  // The median of recent sales per grade, and per condition for an ungraded copy
  // (backend/src/pokeinvestApi.js, issue #205).
  pokeinvest: Object.freeze({
    name: 'PokeInvest',
    url: 'https://www.pokeinvest.io',
    keyField: 'pokeinvest_api_key',
    pricesRaw: true,
  }),
});

// The graders with sales at either service. Any other's slab has its value typed in, and no
// lookup is spent on it.
export const PRICED_GRADERS = Object.freeze(['PSA', 'BGS', 'CGC', 'SGC', 'TAG']);

// What an account that never chose uses, and what an unknown stored value reads
// as: PokemonPriceTracker, the one service there was before PokeInvest.
export const DEFAULT_GRADED_PRICE_PROVIDER = 'pokemonpricetracker';

export function isGradedPriceProvider(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(GRADED_PRICE_PROVIDERS, id);
}

// The stored choice (users.graded_price_provider, NULL for never chosen) as the
// id of a service there is.
export function readGradedPriceProvider(id) {
  return isGradedPriceProvider(id) ? id : DEFAULT_GRADED_PRICE_PROVIDER;
}

// A service by its id, or null. A copy's market_value_source holds other words
// too: 'manual', or whatever an imported file said.
export function gradedPriceProviderInfo(id) {
  return isGradedPriceProvider(id) ? GRADED_PRICE_PROVIDERS[id] : null;
}
