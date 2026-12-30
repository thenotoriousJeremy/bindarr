// The button that fetches a copy's value from its owner's price service
// (card/CopyForm, POST /api/collection/:id/market-value/fetch), and
// how a value fetched that way names where it came from. Pure, so node:test can
// hold the rules.
import { GRADED_PRICE_PROVIDERS, PRICED_GRADERS, gradedPriceProviderInfo, readGradedPriceProvider } from '../../../shared/gradedPriceProviders.mjs';
import { hasFeature } from './games.js';

const isSlab = (grader) => !!grader && grader !== 'Raw';

// Which button a copy gets: 'graded' for a slab, 'sold' for an ungraded copy that
// the owner's service prices from its sales, or null for none.
//
//   grader          the grader in the edit form, which may not be saved yet;
//   savedGrader     the grader the copy is saved with, which is what the fetch reads;
//   game, tcgplayerProductId   the card's;
//   mixedCondition  the form edits copies of more than one condition;
//   user            the signed-in user (graded_price_provider and the has_* flags).
//
// A slab gets the button whatever the service, as it always has: the server says
// what is missing (a key, a grade, a Pokémon card). One whose grader neither service
// has sales for (AGS) gets none. An ungraded copy gets it only
// when the fetch can work, so most collections never see it: the chosen service
// prices ungraded copies (PokeInvest), its key is saved, the card is a Pokémon
// card, and it has the TCGplayer product id PokeInvest finds a card by. A copy
// still saved as a slab does not, while the form says Raw: the fetch would price
// the slab it still is. Nor do copies of several conditions edited together: an
// ungraded copy is priced at its condition, and they have no one condition.
export function valueFetchKind({ grader, savedGrader, game, tcgplayerProductId, mixedCondition = false } = {}, user = null) {
  if (isSlab(grader)) return PRICED_GRADERS.includes(grader) ? 'graded' : null;
  if (isSlab(savedGrader) || mixedCondition) return null;
  const provider = GRADED_PRICE_PROVIDERS[readGradedPriceProvider(user?.graded_price_provider)];
  if (!provider.pricesRaw || !user?.[`has_${provider.keyField}`]) return null;
  if (!hasFeature(game, 'gradedPrices') || !tcgplayerProductId) return null;
  return 'sold';
}

// Whether a slab's value can be fetched with nothing more to set up: it has a grade, there
// are prices for slabs of its game, and the key of the owner's service is saved.
export function canPriceSlab({ grader, grade, game } = {}, user = null) {
  const { keyField } = GRADED_PRICE_PROVIDERS[readGradedPriceProvider(user?.graded_price_provider)];
  return PRICED_GRADERS.includes(grader) && grade != null && hasFeature(game, 'gradedPrices') && !!user?.[`has_${keyField}`];
}

// Whether a price key is all that a slab's value waits for: a key does nothing for a grader
// or a game that neither service has sales for.
export function needsPriceKey({ grader, game } = {}, user = null) {
  return PRICED_GRADERS.includes(grader) && hasFeature(game, 'gradedPrices') && !canPriceSlab({ grader, game, grade: 1 }, user);
}

// A fetched value's source as people know it: the service's name and site for
// the id a fetch stores in market_value_source, or null for any other word (an
// imported file keeps whatever it said).
export function valueSource(id) {
  const info = gradedPriceProviderInfo(id);
  return info ? { name: info.name, url: info.url } : null;
}
