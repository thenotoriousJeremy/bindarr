// Non-English Pokémon cards, via TCGdex (https://tcgdex.dev).
//
// Why a second Pokémon provider exists: pokemontcg.io v2 is English-only. Its
// 174 sets are the Western releases, and Japan-exclusive sets are simply not in
// it — sv2a (ポケモンカード151) returns nothing. No parameter fixes that, so
// every non-English Pokémon lookup comes from here instead. TCGdex carries 11
// languages with localized names, localized art and Cardmarket prices.
//
// Shape of this module deliberately mirrors tcgApi.js: searchCards returns
// { cards, total } of card_cache-shaped rows, so routes/collection.js can pick a
// provider and treat the answer identically.
const db = require('./db');
const { parseCardRow, recordStoredPrice } = require('./utils/priceHelpers');
const { runSweep, leftDue, cardsToPriceSql } = require('./utils/priceSweeps');
const { parseSetList } = require('./utils/setQuery');
const cardSearchSql = require('./utils/cardSearchSql');
const { cacheNormalizedCards } = require('./utils/cardCache');
const languages = require('./utils/languages');
const { pruneStaleSets } = require('./utils/setCatalogue');
const { sameNumber } = require('./utils/setCatalogueMatch');
const { codesOf } = require('./utils/setCodes');
const { createProviderClient } = require('./utils/providerClient');

const API_BASE_URL = 'https://api.tcgdex.net/v2';

// Not serialized: TCGdex publishes no rate limit, and fan-out is capped below
// (HYDRATE_CONCURRENCY). A 429 still pauses every request (utils/providerClient).
const tcgdex = createProviderClient({
  name: 'tcgdex',
  label: 'TCGdex',
  baseURL: API_BASE_URL,
  timeout: 10000,
  serial: false,
});
const { client } = tcgdex;

// TCGdex publishes no rate limit, but a search hydrates one request per result,
// so cap the fan-out rather than firing 60 sockets at someone else's free API.
const HYDRATE_CONCURRENCY = 6;
const CACHE_AGE_LIMIT_MS = 1000 * 60 * 60 * 24 * 3; // 3 days, same as the other providers

// Ids must carry the language: the SAME set id exists in several languages
// (sv03 is published in en, fr, de, ...), so "SV2a-004" alone is ambiguous and
// would make a German card overwrite the Japanese one in card_cache.
const cardId = (lang, id) => `tcgdex-${lang}-${id}`;

// TCGdex serves art from a CDN path with no extension; the size is the last
// segment. `low` is ~245px like pokemontcg.io's `small`, which is what the card
// grids want — the inspector's zoom is still served the same URL, so keep the
// cheap one rather than pushing 210 high-res images through a set browse.
//
// WebP, not PNG: the same 245px image measured 18 KB against 60 KB as PNG (five
// cards, 2026-11-15), so a set browse moves a third of the bytes. Every browser
// and WebView the app supports decodes it. db.js rewrites rows cached as PNG.
const imageUrl = (image) => (image ? `${image}/low.webp` : '');

// Cardmarket quotes in EUR while TCGplayer quotes USD, and TCGdex hands back
// whichever it has (non-English cards are Cardmarket-only). ONE of the two prices
// the whole row: TCGplayer when it quotes any finish, else Cardmarket, the same
// rule the Scryfall and pokemontcgapi clients follow. Falling back per finish put
// a €0.50 normal and a €1.20 reverse next to a $4.97 holo, all labelled USD,
// because price_currency can only name one currency for the row.
function extractPrices(pricing) {
  const cm = (pricing && pricing.cardmarket) || {};
  const tp = (pricing && pricing.tcgplayer) || {};
  const market = (v) => (v && (v.marketPrice ?? v.midPrice)) || null;

  const tcgplayer = {
    normal: market(tp.normal),
    holofoil: market(tp.holofoil),
    reverse: market(tp.reverseHolofoil),
  };
  const useTcgplayer = tcgplayer.normal != null || tcgplayer.holofoil != null || tcgplayer.reverse != null;
  const { normal, holofoil, reverse } = useTcgplayer ? tcgplayer : {
    normal: cm.avg ?? cm.trend ?? null,
    holofoil: cm['avg-holo'] ?? cm['trend-holo'] ?? null,
    // Cardmarket does not split reverse-holo on the cards TCGdex exposes; read the
    // keys anyway so the day it does, they land in the right column.
    reverse: cm['avg-reverse'] ?? cm['trend-reverse'] ?? null,
  };

  return {
    price_trend: normal ?? holofoil ?? reverse ?? 0,
    price_normal: normal,
    price_holofoil: holofoil,
    price_reverse_holofoil: reverse,
    // Cardmarket's rolling averages are real computed sales data — the same
    // series tcgApi stores for English cards, so the price charts keep working.
    // Always Cardmarket's, so always EUR (routes/stats.js avgCurrency), whichever
    // marketplace priced the finishes above.
    price_avg1: cm.avg1 > 0 ? cm.avg1 : null,
    price_avg7: cm.avg7 > 0 ? cm.avg7 : null,
    price_avg30: cm.avg30 > 0 ? cm.avg30 : null,
    // Which of the two answered, so the UI can name it instead of guessing. TCGdex
    // carries a tcgplayer block for some Western cards and Cardmarket for the rest,
    // and the two are different currencies — that mixing is what price_currency
    // exists to record. tcgcsvApi overwrites both for any card it can place.
    price_source: 'tcgdex',
    price_currency: useTcgplayer ? 'USD' : 'EUR',
  };
}

// pokemontcg.io writes "Pokémon" with the accent and spaces its stages; matching
// it keeps one set of supertype/subtype filter values across both providers
// instead of splitting every filter dropdown in two.
const SUPERTYPES = { Pokemon: 'Pokémon', Trainer: 'Trainer', Energy: 'Energy' };
const spaceStage = (s) => String(s || '').replace(/(Stage)(\d)/, '$1 $2');

// What kind of card it is, in the app's words. Shared with pokemonDetails.js.
const kindOf = (card) => ({
  supertype: SUPERTYPES[card.category] || card.category || '',
  subtypes: card.stage ? [spaceStage(card.stage)] : [],
  types: card.types || [],
});

// Several cards at once, for pokemonDetails.js.
const graphql = (url, body) => tcgdex.post(url, body, { timeout: 20000 });

// A full TCGdex card -> the card_cache shape the rest of the app speaks.
function normalizeCard(card, lang) {
  const code = languages.toCode(lang);
  const name = card.name || '';
  const cardmarketId = card.pricing && card.pricing.cardmarket ? card.pricing.cardmarket.idProduct : null;
  return {
    id: cardId(code, card.id),
    // Unlike Scryfall, TCGdex has no English name to fall back on for a
    // Japan-exclusive card — the localized name is the only name there is. So it
    // goes in BOTH columns: `name` so search/sort keep working, `printed_name` so
    // the UI knows it is already localized and shows it as-is.
    name,
    printed_name: name,
    ...kindOf(card),
    // A set list's card says Common until it is known (utils/cardBrief.js). One that came
    // whole and has no rarity is not a Common.
    rarity: card.rarity || (card.category ? null : 'Common'),
    set_id: (card.set && card.set.id) || '',
    set_name: (card.set && card.set.name) || '',
    number: card.localId != null ? String(card.localId) : '',
    image_url: imageUrl(card.image),
    ...extractPrices(card.pricing),
    cmc: null,
    color_identity: [],
    game: 'pokemon',
    language: languages.toName(code),
    // Cardmarket link built from the idProduct the price itself came from, so it
    // opens the exact product rather than a search — which matters here more than
    // anywhere, since a search on a Japanese name finds nothing on a site that
    // indexes English.
    //
    // The `Products?idProduct=` form is not guessed: it is what Scryfall emits for
    // Magic (`cardmarket.com/en/Magic/Products?idProduct=89216`), swapping the game
    // segment the same way this codebase already does elsewhere. Cardmarket blocks
    // automated requests, so it could not be probed directly.
    tcgplayer_url: null, // TCGdex carries no TCGplayer id for non-English cards
    cardmarket_url: cardmarketId ? `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${cardmarketId}` : null,
  };
}

const cacheCards = (cards, opts) => cacheNormalizedCards(cards, 'pokemon', opts);

// Rows as card_cache now holds them, in the order asked for. Every path that
// re-caches a card answers with this rather than with the card it just
// normalized: cacheNormalizedCards keeps a TCGCSV price, product id and links over
// what TCGdex sent (see utils/cardCache), so the fresh card is not what was
// stored, and handing it on showed and recorded a price the row does not have.
async function storedCards(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = await db.all(`SELECT * FROM card_cache WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
    for (const r of rows) out.set(r.id, parseCardRow(r));
  }
  return ids.map(id => out.get(id)).filter(Boolean);
}
const storedCard = async (id) => (await storedCards([id]))[0] || null;

// Fill in a row cached from a set brief (name/number/image only). Safe to call for
// any TCGdex id: it no-ops when the row already has full card data.
//
// Thinness is detected from the ROW, not from its timestamp. A stale stamp only
// marks rows written after that behaviour existed, and the freshness check in
// getCardById would happily hand a brief-shaped row straight back — which is
// exactly how a scanned card kept its defaulted rarity and $0.00. `supertype` is
// the tell: every hydrated card has one, no brief does.
async function hydrateCard(id) {
  const row = await db.get(`SELECT supertype, last_updated FROM card_cache WHERE id = ?`, [id]);
  if (!row) return null;
  const thin = !row.supertype;
  const stale = Date.now() - new Date(row.last_updated).getTime() >= CACHE_AGE_LIMIT_MS;
  if (!thin && !stale) return null;

  const code = idLanguage(id);
  if (!code) return null;
  // Fetch directly rather than through getCardById: that returns the cached row
  // when it looks fresh, which is the case this function exists to break out of.
  const card = normalizeCard(await fetchFullCard(code, providerId(id)), code);
  await cacheCards([card]);
  return storedCard(card.id);
}

// Run `fn` over `items` at most HYDRATE_CONCURRENCY at a time, dropping failures.
// `strict` lets a failure through instead, for a caller that has to tell "TCGdex
// is down" from "nothing matched".
async function mapLimited(items, fn, { strict = false } = {}) {
  const out = [];
  for (let i = 0; i < items.length; i += HYDRATE_CONCURRENCY) {
    const batch = await Promise.all(
      items.slice(i, i + HYDRATE_CONCURRENCY).map(it => (strict ? fn(it) : fn(it).catch(() => null)))
    );
    out.push(...batch.filter(Boolean));
  }
  return out;
}

// A search returns "briefs" — id, localId, name, image and nothing else. Set,
// rarity, types and prices only exist on the full card, so each result has to be
// fetched. Rows land in card_cache, so the next search for them is local.
const fetchFullCard = (lang, id) => tcgdex.get(`/${lang}/cards/${encodeURIComponent(id)}`).then(r => r.data);

// TCGdex filters briefs with `field=value` (exact) or `field=like:value`
// (substring, case-insensitive). There is no `set` field on a brief, so a
// set-scoped search reads the set endpoint instead — one request that also
// carries the set's localized name.
//
// `paged` says whether TCGdex already applied our page window. A set browse gets
// the whole set in one response and is sliced locally; a name search is paged
// server-side so we never pull (or hydrate) more than one page.
//
// A set this language does not have (404) adds nothing; any other failure is
// thrown, so the search can say TCGdex is unavailable. Dropping those as well
// made an outage answer "no results", which reads as "no such card".
async function searchBriefs(lang, name, setList, page, limit) {
  if (setList.length) {
    const perSet = await mapLimited(setList, async (set) => {
      try {
        const { data } = await tcgdex.get(`/${lang}/sets/${encodeURIComponent(set)}`);
        return data.cards || [];
      } catch (e) {
        if (e.response && e.response.status === 404) return [];
        throw e;
      }
    }, { strict: true });
    return { briefs: perSet.flat(), paged: false };
  }
  if (!name) return { briefs: [], paged: true };
  const { data } = await tcgdex.get(`/${lang}/cards`, {
    params: { name: `like:${name}`, 'pagination:page': page, 'pagination:itemsPerPage': limit },
  });
  return { briefs: data || [], paged: true };
}

// No number asked for matches everything; otherwise the shared collector-number
// rule (utils/setCatalogueMatch). It used to fall back to parseInt, which took
// '4a' for card 4.
const numberMatches = (localId, wanted) => !String(wanted ?? '').trim() || sameNumber(localId, wanted);

// Same options object as tcgApi/scryfallApi — see the note there.
async function searchCards({
  name = '', number = '', set = '', scope = 'database', userId = null,
  lang = 'en', page = 1, limit = 60,
} = {}) {
  const cards = await runSearch(name, number, set, scope, userId, lang || 'en', page, limit);
  // TCGdex sends no total-count header, so the caller shows what it has. The UI
  // already handles a null total (it falls back to the loaded count).
  return { cards, total: null };
}

// `page` is 1-based over `limit`-sized pages, matching the other providers.
async function runSearch(nameQuery = '', numberQuery = '', setQuery = '', scope = 'database', userId = null, lang = 'ja', page = 1, limit = 60) {
  const code = languages.toCode(lang);
  const langName = languages.toName(code);
  const offset = (page - 1) * limit;
  const name = (nameQuery || '').trim();
  const number = (numberQuery || '').trim().replace(/^#/, '').split('/')[0].trim();
  const setList = parseSetList(setQuery);

  // 1. Collection-only search — never touches the network.
  //
  // No language filter, unlike the local-cache query below. This used to filter,
  // and it was the odd one out: the same "what do I own" search returned
  // different rows depending on the UI language, so browsing in Japanese hid the
  // English copies of the very cards being looked for. You own the card whatever
  // language you own it in. See utils/cardSearchSql.
  if (scope === 'collection') {
    if (!userId) return [];
    const { sql, params } = cardSearchSql.collectionQuery('pokemon', {
      userId, name, number, setList, limit, offset,
    });
    return (await db.all(sql, params)).map(parseCardRow);
  }

  // 2. Local cache, scoped to this language so English rows can't answer a
  // Japanese search. Kept as a closure: an internet-scope search skips it here
  // but still wants it as a fallback when TCGdex is unreachable.
  const queryLocal = async () => {
    const { sql, params } = cardSearchSql.localCacheQuery('pokemon', {
      language: langName, name, number, setList, limit, offset,
    });
    return db.all(sql, params);
  };

  // The cards TCGdex does not have (TCGplayer-only, pokemonTcgplayer.js) live in the
  // same cache, so they answer the local query below. Brought up to date in the
  // background: this search serves what is cached, and never waits on it.
  require('./pokemonTcgplayer').ensure(langName).catch(() => {});

  let localResults = [];
  if (scope !== 'internet') {
    localResults = await queryLocal();
    // TCGplayer-only rows alone do not settle a search: the TCGdex card a user
    // means may simply not be cached yet, so TCGdex is still asked and its cards
    // come first.
    const onlyFallback = localResults.length > 0 && localResults.every(r => String(r.id).startsWith('tcgplayer-'));
    if (localResults.length > 0 && !onlyFallback) {
      // Only TCGdex's own rows can be refreshed from TCGdex.
      const stale = localResults.filter(r => String(r.id).startsWith('tcgdex-')
        && (Date.now() - new Date(r.last_updated).getTime()) > CACHE_AGE_LIMIT_MS);
      if (stale.length > 0) refreshInBackground(code, stale);
      return localResults.map(parseCardRow);
    }
  }

  // 3. TCGdex.
  try {
    const { briefs, paged } = await searchBriefs(code, name, setList, page, limit);
    const lowerName = name.toLowerCase();
    // A number filter is applied here rather than upstream: TCGdex can only match
    // localId exactly, and collector numbers arrive zero-padded ("004") or not
    // ("4") depending on where they were typed.
    // ponytail: on a name search the number filter only sees the page TCGdex
    // returned. A number is only reliable alongside a set anyway (same reason the
    // English path refuses a bare number search), and that path reads the whole set.
    const matched = briefs.filter(b =>
      numberMatches(b.localId, number) &&
      (!name || String(b.name || '').toLowerCase().includes(lowerName))
    );
    if (matched.length === 0) return localResults.map(parseCardRow);

    // Only the requested page gets hydrated — one request per card, so paging is
    // what keeps a 210-card set browse from becoming 210 requests at once.
    const window = paged ? matched.slice(0, limit) : matched.slice(offset, offset + limit);
    let lastError = null;
    const full = await mapLimited(window, b => fetchFullCard(code, b.id).catch((e) => { lastError = e; throw e; }));
    // Briefs listed and not one card fetched is an outage, not an empty result:
    // let it reach the handler below, which serves the cache or says so.
    if (!full.length && lastError) throw lastError;
    if (full.length < window.length) console.warn(`TCGdex search (${code}): ${window.length - full.length} of ${window.length} cards could not be fetched.`);
    const cards = full.map(c => normalizeCard(c, code));
    if (cards.length > 0) await cacheCards(cards);
    // TCGplayer-only matches from the local cache follow TCGdex's own.
    return (await storedCards(cards.map(c => c.id)))
      .concat(localResults.filter(r => String(r.id).startsWith('tcgplayer-')).map(parseCardRow));
  } catch (error) {
    console.error(`TCGdex search failed (${code}):`, error.message);
    // Same rule as the other providers: serve the cache before admitting defeat,
    // and only report an outage when there is genuinely nothing to show — an
    // empty result would otherwise read as "no such card".
    const cached = scope === 'internet' ? await queryLocal() : localResults;
    if (cached.length > 0) {
      console.warn(`TCGdex unavailable — serving ${cached.length} cached match(es).`);
      return cached.map(parseCardRow);
    }
    if (error.response && error.response.status === 404) return [];
    throw new Error('UPSTREAM_UNAVAILABLE');
  }
}

// Re-fetch stale rows and record any price movement. Fire-and-forget: the search
// that triggered it has already answered from cache (utils/backgroundWork: on a
// phone, a background job of its own).
function refreshInBackground(code, rows) {
  require('./utils/backgroundWork').start('TCGdex search price refresh', async () => {
    try {
      const fresh = await mapLimited(rows, async (row) => {
        const raw = await fetchFullCard(code, providerId(row.id));
        return normalizeCard(raw, code);
      });
      if (fresh.length) await cacheCards(fresh);
      for (const card of fresh) await recordStoredPrice(card.id);
    } catch (e) {
      console.error('TCGdex background refresh failed:', e.message);
    }
  });
}

// Split "tcgdex-ja-SV2a-004" back into its language and the provider's own id.
//
// This matches against the known language codes instead of a `[a-z]{2}` pattern
// on purpose: TCGdex set ids contain dashes AND can be two lowercase letters
// ("lc-3", "ex-12"), so a generic pattern reads "tcgdex-en-lc-3" as language
// "en-lc" and card "3". Codes are tried longest-first so "zh-tw" wins over "zh".
const CODES = languages.LANGUAGES.map(l => l.code).sort((a, b) => b.length - a.length);

function splitId(id) {
  const s = String(id || '');
  if (!s.startsWith('tcgdex-')) return { lang: null, id: s };
  const rest = s.slice('tcgdex-'.length);
  for (const code of CODES) {
    if (rest.startsWith(`${code}-`)) return { lang: code, id: rest.slice(code.length + 1) };
  }
  return { lang: null, id: rest };
}

// "tcgdex-ja-SV2a-004" -> "SV2a-004"
const providerId = (id) => splitId(id).id;

// Language of a cached row's id, so a sweep knows which language endpoint to ask.
const idLanguage = (id) => splitId(id).lang;

async function getCardById(id) {
  const cached = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [id]);
  if (cached && (Date.now() - new Date(cached.last_updated).getTime() < CACHE_AGE_LIMIT_MS)) {
    return parseCardRow(cached);
  }
  const code = idLanguage(id);
  if (!code) return cached ? parseCardRow(cached) : null;
  try {
    const card = normalizeCard(await fetchFullCard(code, providerId(id)), code);
    await cacheCards([card]);
    return storedCard(card.id);
  } catch (e) {
    console.error(`TCGdex card ${id} lookup failed:`, e.message);
  }
  return cached ? parseCardRow(cached) : null;
}

// The same card in another language, or null.
//
// Scanning matches on ARTWORK, so a French card with no French catalog built is
// matched against the English one and comes back as the English printing. The
// mapping is the id itself: a TCGdex id is `tcgdex-<lang>-<setId>-<number>` and
// the same set id is published across languages (sv03 exists in en, fr, de, ...),
// so swapping the language segment addresses the same card. See the note on
// `cardId` above — that shared set id is the whole reason ids carry a language.
//
// Two cases deliberately return null rather than guessing:
//
//   · a pokemontcg.io id ("basep-50"), which has no language segment. Its set
//     numbering DISAGREES with TCGdex's for the same set (swsh10.5 vs pgo, sv01
//     vs sv1 — see the note on pokemonApiFor), so there is no honest translation.
//   · a set that does not exist in the target language. Japanese, Korean and
//     Chinese Pokémon have their own set structure (S12, SV2a) rather than
//     localised editions of the English sets, so the swapped id simply 404s.
//
// Both keep the English card the caller already has, which beats showing nothing.
// The real answer for those is a catalog built in that language — then the match
// returns localised ids directly and this is never consulted.
async function getPrintingInLang(id, lang) {
  const want = languages.toCode(lang);
  const have = idLanguage(id);
  if (!have || have === want) return null;
  const localized = await getCardById(cardId(want, providerId(id))).catch(() => null);
  // getCardById falls back to a cached row when the fetch fails, so confirm the
  // row we got is really in the language asked for before preferring it.
  if (!localized || languages.toCode(localized.language) !== want) return null;
  return localized;
}

// Every set TCGdex publishes for a language, in the shape /api/sets returns. Not
// written to the `sets` table on purpose: the same set id exists in several
// languages with different names and card counts, and that table is keyed by id
// alone. Cached in memory instead — set lists change a few times a year.
const setsCache = new Map(); // lang -> { at, sets }
const SETS_TTL_MS = 1000 * 60 * 60 * 12;

// `fresh` skips the memory cache: the set refresh asks because a set may have been
// released since, which twelve hours of cache would hide.
async function listSets(lang, { fresh = false } = {}) {
  const code = languages.toCode(lang);
  const hit = setsCache.get(code);
  if (!fresh && hit && Date.now() - hit.at < SETS_TTL_MS) return hit.sets;
  const { data } = await tcgdex.get(`/${code}/sets`);
  // A set brief carries id, name and cardCount only. Release date, series and
  // logos live on the per-set endpoint, and 177 extra requests to decorate an
  // autocomplete is not a trade worth making — the list already arrives oldest
  // first, which is the order the set pickers expect.
  const sets = (data || []).map(s => ({
    id: s.id,
    name: s.name,
    series: '',
    printed_total: (s.cardCount && s.cardCount.official) || 0,
    total: (s.cardCount && s.cardCount.total) || 0,
    release_date: '',
    ptcgo_code: codesOf(s.id)[0] || '',
    symbol_url: '',
    logo_url: '',
    game: 'pokemon',
  }));
  setsCache.set(code, { at: Date.now(), sets });
  return sets;
}

// One set's cards as card_cache-shaped rows, from the single set request. Briefs
// only (name, number, art), so the rows are thin and deliberately NOT cached here:
// upserting a brief over a hydrated row would reset its rarity and prices. Same
// signature as pokemontcgapi.getSetCards, so a caller holding either client can ask.
async function getSetCards(setId, lang = 'en') {
  const code = languages.toCode(lang);
  const { data } = await tcgdex.get(`/${code}/sets/${encodeURIComponent(setId)}`);
  const set = { id: (data && data.id) || setId, name: (data && data.name) || setId };
  return ((data && data.cards) || []).map(brief => normalizeCard({ ...brief, set }, code));
}

// Pokémon TCG Pocket — the phone game. Its cards have artwork and set codes but
// no physical printing, so they can never be the answer to a camera scan. TCGdex
// publishes them alongside the paper sets with nothing on the set brief to tell
// them apart, which is how 14 of them (2,321 artworks) ended up in the scan index:
// dead weight on every recall pass, and a live source of confident wrong answers,
// since Pocket art is largely redrawn from paper cards.
//
// Scryfall marks its digital sets and setIndex.listAllSets filters on that flag
// for MTG; this constant is the Pokémon equivalent.
const DIGITAL_SERIES = 'tcgp';

// Which series each set belongs to, as setId -> { id, name }.
//
// A set brief carries no series (see listSets) and the per-set endpoint does —
// but asking that 218 times to answer "which of these are digital" is not a trade
// worth making, and this runs behind a panel that re-polls every 1.5s. The series
// endpoints invert the question: one request for the series list plus one per
// series (~22 total) returns every set already grouped. Same answer, a tenth of
// the traffic.
//
// Cached as long as the set list, since a set's series never changes after it
// ships. A series whose detail request fails is skipped rather than fatal: the
// caller's fallback ("no series known") degrades to showing the set, which is the
// safe direction — better a digital set slips into the catalogue than a network
// blip silently drops half the paper sets from a build.
const seriesCache = new Map();   // lang -> { at, bySet }

async function listSeries(lang) {
  const code = languages.toCode(lang);
  const hit = seriesCache.get(code);
  if (hit && Date.now() - hit.at < SETS_TTL_MS) return hit.bySet;

  const { data } = await tcgdex.get(`/${code}/series`);
  const details = await mapLimited(data || [], async (s) => {
    const r = await tcgdex.get(`/${code}/series/${encodeURIComponent(s.id)}`);
    return { id: s.id, name: s.name || s.id, sets: r.data.sets || [] };
  });

  const bySet = new Map();
  for (const serie of details) {
    for (const s of serie.sets) {
      if (s && s.id) bySet.set(s.id, { id: serie.id, name: serie.name });
    }
  }
  seriesCache.set(code, { at: Date.now(), bySet });
  return bySet;
}

// Give every set without a printed code the one utils/setCodes knows for it.
async function writeCodes() {
  const rows = await db.all(`SELECT id FROM sets WHERE game = 'pokemon' AND COALESCE(ptcgo_code, '') = ''`);
  const codes = Object.fromEntries(rows.map(r => [r.id, codesOf(r.id)[0]]).filter(([, code]) => code));
  if (!Object.keys(codes).length) return;
  await db.run(
    `UPDATE sets SET ptcgo_code = (SELECT value FROM json_each(?) WHERE key = sets.id)
      WHERE game = 'pokemon' AND id IN (SELECT key FROM json_each(?))`, [JSON.stringify(codes), JSON.stringify(codes)]
  );
}

// Fill the `sets` table from TCGdex, for installs where TCGdex is the configured
// Pokémon provider.
//
// The set catalogue used to come from pokemontcg.io unconditionally while the
// CARDS followed the provider setting — so an install switched to TCGdex cached
// cards under TCGdex ids (sv01, swsh10.5, me01) and then browsed a set list
// numbered by pokemontcg.io (sv1, pgo, me1). That is the exact mismatch
// utils/pokemonProvider was written to prevent, one layer up.
//
// Two passes on purpose. The brief list is one request and is enough to browse
// and to scope a scan, so it is written first and immediately. Release dates,
// series and logos only exist on the per-set endpoint, and chronological binder
// sorting needs the dates — so those are filled in afterwards, four at a time,
// and a failure there leaves a usable row rather than no row.
//
// The list is an upsert that leaves those detail columns alone, and details are
// fetched only for sets that do not have them yet: a new release, or one an
// earlier refresh failed to date. It used to INSERT OR REPLACE every row with an
// empty date and then refetch all ~220, dropping failures — so one TCGdex hiccup
// left sets undated for a week, and chronological binders sorted them first.
// A refresh is now one request plus one per set that is missing its details.
// The printed codes (utils/setCodes) are written at every start: a set dated before
// they were known is not asked about again.
async function fetchAndCacheSets(force = false) {
  try {
    await writeCodes();
    const existing = await db.get(`SELECT COUNT(*) n FROM sets WHERE game = 'pokemon'`);
    // Rows numbered by the OTHER provider must not count as "already populated",
    // so the caller forces a re-sync when the setting changes.
    if (!force && existing && existing.n > 0) {
      console.log(`Pokemon sets already populated (${existing.n} sets). Skipping TCGdex fetch.`);
      return;
    }
    console.log('Fetching sets from TCGdex...');
    const sets = await listSets('en', { fresh: force });
    if (!sets.length) throw new Error('TCGdex returned no sets');
    for (const s of sets) {
      await db.run(
        `INSERT INTO sets (id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url, game)
         VALUES (?, ?, '', ?, ?, '', '', '', '', 'pokemon')
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, printed_total = excluded.printed_total,
           total = excluded.total, game = excluded.game`,
        [s.id, s.name, s.printed_total || 0, s.total || 0]
      );
    }
    await writeCodes();
    console.log(`Cached ${sets.length} Pokemon sets from TCGdex.`);
    await pruneStaleSets(sets.map(s => s.id), 'TCGdex');

    const undated = new Set((await db.all(
      `SELECT id FROM sets WHERE game = 'pokemon' AND (release_date IS NULL OR release_date = '')`
    )).map(r => r.id));
    const toDate = sets.filter(s => undated.has(s.id));
    if (!toDate.length) return;
    console.log(`TCGdex sets: filling in dates and series for ${toDate.length} set(s)...`);
    const series = await listSeries('en').catch(() => new Map());
    let dated = 0;
    await mapLimited(toDate, async (s) => {
      const { data } = await tcgdex.get(`/en/sets/${encodeURIComponent(s.id)}`);
      await db.run(
        `UPDATE sets SET release_date = ?, series = ?, symbol_url = ?, logo_url = ?,
                ptcgo_code = CASE WHEN COALESCE(ptcgo_code, '') = '' THEN ? ELSE ptcgo_code END
          WHERE id = ? AND game = 'pokemon'`,
        // Slashes, not TCGdex's hyphens: compartmentSort orders by this column as a
        // STRING (`ORDER BY release_date ASC`), and pokemontcg.io wrote YYYY/MM/DD.
        // Mixing the two formats sorts '-' before '/' and puts 2026 ahead of 2023 —
        // which is exactly what a chronological binder must not do on an install
        // that holds rows from both providers.
        [String(data.releaseDate || '').replace(/-/g, '/'),
          (series.get(s.id) || {}).name || (data.serie && data.serie.name) || '',
          data.symbol || '', data.logo || '', (data.abbreviation && data.abbreviation.official) || data.tcgOnline || '', s.id]
      );
      dated++;
      return true;
    });
    console.log(`TCGdex sets: dated ${dated} of ${toDate.length} that had no release date.`);
  } catch (error) {
    console.error('Error fetching TCGdex sets:', error.message);
  }
}

// Price sweep for owned/decked non-English Pokémon cards. tcgApi's sweep skips
// these (their ids 404 on pokemontcg.io), so this is their only refresh path.
// `force` bypasses the once-a-day gate (used by the scheduled daily run, which is
// already on the right cadence). Without the gate the boot sweep re-ran on every
// restart — which under nodemon means every code edit.
async function updateCollectionPrices(force = false) {
  await runSweep({
    key: 'tcgdex',
    force,
    source: 'tcgdex',
    notDue: { log: 'Skipping TCGdex price update: already swept within the last 24h.' },
    failed: (err) => console.error('Error during TCGdex price update:', err.message),
    price: async () => {
      const rows = await db.all(cardsToPriceSql(alias => `${alias}.card_id AS id`,
        `cc.game = 'pokemon' AND cc.language != 'English' AND cc.id NOT LIKE 'tcgplayer-%'`));
      const owned = rows.filter(r => idLanguage(r.id));
      if (owned.length === 0) return leftDue();
      console.log(`Starting TCGdex price update for ${owned.length} unique cards...`);
      let lastError = null;
      const fetchOne = async (row) => {
        const code = idLanguage(row.id);
        try {
          return normalizeCard(await fetchFullCard(code, providerId(row.id)), code);
        } catch (e) {
          lastError = e;
          throw e;
        }
      };
      // A first batch with not one answer is TCGdex being down, not a few cards
      // missing: report it and leave the sweep due, rather than walking every
      // card into a timeout and then marking a sweep that priced nothing as done
      // — which skipped a whole interval with no word to anyone.
      const probe = owned.slice(0, HYDRATE_CONCURRENCY * 2);
      const fresh = await mapLimited(probe, fetchOne);
      if (!fresh.length) {
        throw new Error(`every TCGdex price request failed (${probe.length} cards tried): ${lastError && lastError.message}`);
      }
      fresh.push(...await mapLimited(owned.slice(probe.length), fetchOne));
      if (fresh.length) await cacheCards(fresh);
      // The sweep already visits every non-English card owned, which makes it the one
      // place rows added before English names were learned can catch up. One extra
      // request each, once: afterwards the row no longer qualifies.
      await mapLimited(fresh, learnEnglishName);
      for (const card of fresh) await recordStoredPrice(card.id);
      console.log(`TCGdex price update complete: ${fresh.length} priced.`);
      return undefined;
    },
  });
}

// Teach a localized row the card's English name, so a collection can be searched in
// English as well as in the language printed on the card.
//
// Magic needs none of this: Scryfall gives every printing an English `name` plus the
// localized `printed_name`. TCGdex has ONE name per language, so normalizeCard above
// writes the localized one into both columns — and a Japanese card was then findable
// only by typing Japanese, which is not much use to someone whose keyboard is not.
//
// The English sibling is one request away whenever the set exists in English (sv03
// does, sv2a does not), because ids differ only in their language segment. So ask for
// it once — when a card is actually being kept, or when the price sweep next visits
// it — and store it in `name`. Display reads printed_name and is unchanged; search
// reads both columns (see utils/cardSearchSql and CopyList's filter).
//
// Cheap on a repeat: the English row caches like any other, and once the name is
// learned this returns on the second line. Never fatal — a Japan-exclusive card keeps
// the localized name in both columns, which is exactly the old behaviour.
async function learnEnglishName(card) {
  const have = card && idLanguage(card.id);
  if (!have || have === 'en') return card;
  if (!card.printed_name || card.name !== card.printed_name) return card;
  const english = await getPrintingInLang(card.id, 'en').catch(() => null);
  if (!english || !english.name || english.name === card.name) return card;
  await db.run(`UPDATE card_cache SET name = ? WHERE id = ?`, [english.name, card.id]);
  return { ...card, name: english.name };
}

// `client` is exported for tests (stub the axios adapter), like tcgApi.tcgClient.
module.exports = {
  cardId, kindOf, graphql,
  searchCards, getCardById, getPrintingInLang, hydrateCard, listSets, getSetCards, fetchAndCacheSets, cacheCards, normalizeCard,
  updateCollectionPrices, learnEnglishName, providerId, idLanguage, client,
  // setIndex.listAllSets filters digital sets out of a build with these, and
  // globalIndex groups the coverage breakdown by series.
  listSeries, DIGITAL_SERIES,
};
