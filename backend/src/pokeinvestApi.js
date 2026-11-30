// Sold prices from PokeInvest's data API (issue #205): what copies of a Pokémon
// card actually sold for, at a slab's grade or at an ungraded copy's condition.
//
// The second service the per-copy value lookup can ask, next to
// PokemonPriceTracker (gradedPrices.js), chosen per account in Settings
// (users.graded_price_provider, shared/gradedPriceProviders.mjs). Every number is
// the median of completed sales in a recent window, with the count of sales
// behind it: per grade at PSA, BGS, CGC, SGC and TAG (and ACE, which Bindarr does
// not record), half grades included, and for ungraded copies per condition. A
// median is published only when at least three sales back it; a grade with fewer
// is left out of the answer, not estimated.
//
// Calls are the design constraint, as credits are for gradedPrices.js: the free
// key is 1,000 calls a month and every lookup is one. So this is the same button:
// one request per press, the exact card by its TCGplayer product id, no name
// search, no sweep, no background refresh and nothing cached in front of a press.
// A collection-wide price source cannot be built on that budget, and is not.
//
// The API (https://www.pokeinvest.io/data-api, and /openapi.json there):
//   GET /api/prices/{card}, with the key in an X-API-Key header. {card} is a
//   PokeInvest id (pi_16322), the number in a card page's URL, or a TCGplayer
//   product id. The answer, as far as it is read here:
//     { tcgplayer_id, name, currency: 'USD',
//       graded: [{ grader: 'PSA', grade: '10', median_usd, sales, window_days }, ...],
//       ungraded: { median_usd, sales, window_days,
//                   by_condition: { near_mint: { median_usd, sales, window_days }, ... } } }
//   401 is a key that is missing, unknown or used up, 404 an unknown card, 429
//   the monthly limit.
const { createProviderClient } = require('./utils/providerClient');
const { GradedPriceError, inCurrency } = require('./gradedPrices');

const API_BASE_URL = 'https://www.pokeinvest.io';
// What a fetched value's market_value_source says, and the id Settings stores.
const SOURCE = 'pokeinvest';
// Every price field is named *_usd: completed sales in US dollars.
const CURRENCY = 'USD';

// One lookup per button press, so nothing to pace. Nor is there a shared pause
// after a 429: that answer is about one account's key and month, and must not
// hold up the next account's lookup. Like gradedPrices.js, requests go straight
// through the axios client; the provider client is for the shared User-Agent and
// metrics (utils/providerClient).
const { client } = createProviderClient({
  name: 'pokeinvest',
  label: 'PokeInvest',
  baseURL: API_BASE_URL,
  timeout: 15000,
  serial: false,
});

// The graders PokeInvest prices that a copy here can carry
// (routes/collection/shared.js GRADERS), under the names its answers use, which
// are the same names. A grader added to Bindarr later is refused until it is
// known to be priced, rather than asked for and paid for.
const GRADERS = ['PSA', 'BGS', 'CGC', 'SGC', 'TAG'];

// An ungraded copy's condition, by the key PokeInvest splits its sales under.
// Damaged has none, so a damaged copy is not priced.
const CONDITION_KEYS = {
  'Near Mint': 'near_mint',
  'Lightly Played': 'lightly_played',
  'Moderately Played': 'moderately_played',
  'Heavily Played': 'heavily_played',
};

const graderOf = (entry) => String(entry?.grader ?? '').trim().toUpperCase();

// A grade that is a plain number ('10', '9.5'), as a number; anything else null.
// PokeInvest prices a label apart from the number on it ("BGS Black Label, CGC
// Pristine 10 and a plain 10 are different prices"), and a copy here records only
// the number. So a CGC 10 is priced as a plain 10, the one price known to be its
// own, and never as a Pristine 10, which may well not be what the slab says.
function plainGrade(entry) {
  const label = String(entry?.grade ?? '').trim();
  return /^\d+(?:\.\d+)?$/.test(label) ? Number(label) : null;
}

// A median that is there: a positive number of dollars, else null.
function medianOf(stat) {
  const v = stat && typeof stat === 'object' ? stat.median_usd : null;
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() ? Number(v) : NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const countOf = (stat) => (Number.isInteger(stat?.sales) && stat.sales > 0 ? stat.sales : null);

// What a number rests on, as the toast in the card popup says it: "PSA 10: median
// of 12 sales over 90 days". The count is how far to trust it.
function basisOf(label, stat) {
  const sales = countOf(stat);
  const days = Number.isInteger(stat?.window_days) && stat.window_days > 0 ? stat.window_days : null;
  return `${label}: median of ${sales ? `${sales} sale${sales === 1 ? '' : 's'}` : 'recent sales'}${days ? ` over ${days} days` : ''}`;
}

// The slab's grade from the graded list. When it is not there, the refusal names
// what is: "no PSA 2 sales" plus "PSA 8, 9 and 10 have them" is a decision rather
// than a dead end.
function pickGraded(card, grader, grade, cardName) {
  const entries = Array.isArray(card.graded) ? card.graded.filter(e => e && typeof e === 'object') : [];
  const hit = entries.find(e => graderOf(e) === grader && plainGrade(e) === grade && medianOf(e) != null);
  if (hit) return { price: medianOf(hit), count: countOf(hit), basis: basisOf(`${grader} ${grade}`, hit) };

  const priced = entries.filter(e => medianOf(e) != null);
  const sameGrader = [...new Set(priced.filter(e => graderOf(e) === grader).map(e => String(e.grade).trim()))];
  const graders = [...new Set(priced.map(graderOf).filter(Boolean))];
  const onRecord = sameGrader.length
    ? ` ${grader} grades with sales: ${sameGrader.join(', ')}.`
    : (graders.length ? ` Graders with sales: ${graders.join(', ')}.` : '');
  throw new GradedPriceError(404, `No ${grader} ${grade} sales on record at PokeInvest for ${cardName}.${onRecord} Enter the value by hand.`);
}

// An ungraded copy, at its own condition: the value set on a copy is used as it
// is (shared/copyAttributes.mjs), so a Near Mint median on a played copy would
// overvalue it. A Near Mint copy whose condition has too few sales of its own
// falls back to the median of every ungraded sale, and says so; a played copy
// does not, since most of those sales are better copies than it.
function pickUngraded(card, condition, cardName) {
  const ungraded = card.ungraded && typeof card.ungraded === 'object' ? card.ungraded : null;
  const byCondition = ungraded && ungraded.by_condition && typeof ungraded.by_condition === 'object'
    ? ungraded.by_condition
    : {};
  const own = byCondition[CONDITION_KEYS[condition]];
  if (medianOf(own) != null) {
    return { price: medianOf(own), count: countOf(own), basis: basisOf(`Ungraded, ${condition}`, own) };
  }
  if (condition === 'Near Mint' && medianOf(ungraded) != null) {
    return { price: medianOf(ungraded), count: countOf(ungraded), basis: basisOf('Ungraded, any condition', ungraded) };
  }
  const have = Object.keys(CONDITION_KEYS).filter(c => medianOf(byCondition[CONDITION_KEYS[c]]) != null);
  throw new GradedPriceError(404,
    `No ${condition} sales on record at PokeInvest for ${cardName}.` +
    (have.length ? ` Conditions with sales: ${have.join(', ')}.` : '') +
    ' Enter the value by hand.');
}

// PokeInvest's own words, when it sent some: a short string under `error` or
// `message`, never a whole HTML page from something in between.
function detailOf(err) {
  const data = err.response?.data;
  const text = data && typeof data === 'object' ? (data.error ?? data.message) : null;
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.trim();
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
}

// A failed request, in words that say what to do about it (as gradedPrices.js's
// providerError does).
function providerError(err, tcgPlayerId) {
  const status = err.response?.status;
  const detail = detailOf(err);
  // 403, not PokeInvest's 401: a 401 from Bindarr means the caller's own session
  // is gone, and the app signs out on it. PokeInvest answers 401 for a key that
  // is missing, unknown OR used up for the month, so its own words come along
  // when it gives any: they are what tells those apart.
  if (status === 401 || status === 403) {
    return new GradedPriceError(403, `PokeInvest refused the API key${detail ? ` (${detail})` : ''}. Check it in Settings.`);
  }
  if (status === 429) {
    return new GradedPriceError(429,
      `This PokeInvest key has used its calls for the month${detail ? ` (${detail})` : ''}. Enter the value by hand, or fetch it again next month.`);
  }
  if (status === 404) {
    return new GradedPriceError(404, `PokeInvest has no record of this card (TCGplayer product ${tcgPlayerId}). Enter the value by hand.`);
  }
  if (detail) return new GradedPriceError(status >= 500 ? 502 : 400, `PokeInvest lookup failed: ${detail}`);
  return new GradedPriceError(502, `PokeInvest lookup failed: ${err.message}`);
}

// A TCGplayer product id as a path segment: digits, no leading zeros. Null for
// anything else, which is not worth a call.
function productId(value) {
  const s = String(value ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? String(n) : null;
}

// One copy's value from its sales, with the currency it is in.
//
// A slab (`grader` other than Raw) is priced at its grader and grade; an ungraded
// copy at its `condition` (Near Mint when there is none). `game` gates it: the
// service prices Pokémon only. `currency` is the currency the caller stores the
// value in (gradedPrices.inCurrency). Everything that can be refused without
// asking is refused before the request, so a call is only spent on a real
// question.
async function fetchPokeInvestPrice({ game, name, grader, grade, condition, tcgPlayerId, apiKey, currency }) {
  if (game && !require('./utils/games').hasFeature(game, 'gradedPrices')) {
    throw new GradedPriceError(400, 'PokeInvest prices Pokémon cards only. Enter the value by hand for this card.');
  }
  const graded = !!grader && grader !== 'Raw';
  const gradeNumber = Number(grade);
  if (graded) {
    if (!GRADERS.includes(grader)) {
      throw new GradedPriceError(400, `PokeInvest does not price ${grader} slabs. Enter the value by hand.`);
    }
    if (!(gradeNumber > 0)) {
      throw new GradedPriceError(400, 'This copy needs a grader and a numeric grade before a graded price can be looked up.');
    }
  }
  const ungradedCondition = condition || 'Near Mint';
  if (!graded && !CONDITION_KEYS[ungradedCondition]) {
    throw new GradedPriceError(400,
      `PokeInvest prices ungraded copies in Near Mint, Lightly Played, Moderately Played or Heavily Played condition, not ${ungradedCondition}. Enter the value by hand.`);
  }
  if (!apiKey) {
    throw new GradedPriceError(400, 'No PokeInvest API key configured. Add one in Settings, or enter the value by hand.');
  }
  const id = productId(tcgPlayerId);
  if (!id) {
    throw new GradedPriceError(400, 'PokeInvest looks cards up by their TCGplayer product id, and this card has none. Enter the value by hand.');
  }

  let card;
  try {
    card = (await client.get(`/api/prices/${id}`, { headers: { 'X-API-Key': apiKey } })).data;
  } catch (err) {
    throw providerError(err, id);
  }
  if (!card || typeof card !== 'object' || Array.isArray(card) || !('graded' in card || 'ungraded' in card)) {
    throw new GradedPriceError(502, 'PokeInvest sent an answer Bindarr could not read. Enter the value by hand, or try again later.');
  }
  // A bare number is also how PokeInvest writes its own card ids (the number in a
  // card page's URL), and nothing says which of the two it read ours as. The
  // answer names the TCGplayer product it is for: another one means the number
  // found a different card, whose price must not land on this copy.
  const theirName = typeof card.name === 'string' ? card.name.trim() : '';
  const answered = card.tcgplayer_id == null ? '' : String(card.tcgplayer_id).trim();
  if (answered && answered !== id && Number(answered) !== Number(id)) {
    throw new GradedPriceError(404,
      `PokeInvest answered TCGplayer product ${id} with a different card${theirName ? ` (${theirName})` : ''}. Enter the value by hand.`);
  }

  const cardName = theirName || name || `TCGplayer product ${id}`;
  const picked = graded
    ? pickGraded(card, grader, gradeNumber, cardName)
    : pickUngraded(card, ungradedCondition, cardName);
  return inCurrency({ price: picked.price, currency: CURRENCY, basis: picked.basis, count: picked.count, source: SOURCE }, currency);
}

module.exports = {
  fetchPokeInvestPrice, client, plainGrade, medianOf, basisOf, productId, GRADERS, CONDITION_KEYS, SOURCE, CURRENCY,
};
