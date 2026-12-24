// Finding cards: the provider search, a slab's cert lookup, and a card's
// printing in another language. Registered on the collection router (see
// routes/collection.js), which mounts at /api — every path is spelled in full.
const db = require('../../db');
const tcgdexApi = require('../../tcgdexApi');
const cvScan = require('../../cvScan');
const languages = require('../../utils/languages');
const psaApi = require('../../psaApi');
const cardApi = require('../../utils/cardApi');
const { briefFields } = require('../../utils/cardBrief');
const scryfallSyntax = require('../../utils/scryfallSyntax');
const games = require('../../utils/games');
const { byLabel, languageOnLabel } = require('../../utils/slabLabel');
const { pokemonIn } = require('../../utils/pokemonHelper');
const { route } = require('../../utils/route');
const { searchLimiter } = require('../../middleware/auth');
const { toEmbedding } = require('../../scanCandidates');
const { attachOwnedQty } = require('./shared');

// 1. Search cards (proxies to Pokémon TCG, Scryfall, Lorcast or TCGdex + database cache).
// `game` and the PROVIDER route the request; all return the same card shape.
// Pokémon's provider choice by language lives in utils/pokemonProvider, which
// cardApi.apiForGame consults; see scanCandidates.pokemonApiFor for why.

// Normalize search inputs so combined queries (e.g. "Kangaskhan 5/64", "5/64",
// "Kangaskhan #5", "FDN 540") decompose cleanly into name, number, and set.
function normalizeSearchParams({ name = '', number = '', set = '', q = '' }) {
  let cleanName = String(name || '').trim();
  let cleanNumber = String(number || '').trim();
  const cleanSet = String(set || '').trim();
  // A line typed for everything is a name, but for the number it may hold.
  if (!cleanName && !cleanNumber && !cleanSet) cleanName = String(q || '').trim();

  const input = cleanName;
  if (input && !cleanNumber) {
    const pureFrac = input.match(/^#?([A-Z0-9★\-]+)\s*\/\s*[A-Z0-9★\-]+$/i);
    if (pureFrac) {
      cleanNumber = pureFrac[1];
      cleanName = '';
    } else if (/^#?\d+$/i.test(input) || /^#[A-Z0-9★\-]+$/i.test(input)) {
      cleanNumber = input.replace(/^#/, '');
      cleanName = '';
    } else {
      const fracMatch = input.match(/^(.+?)\s+#?([A-Z0-9★\-]+)\s*\/\s*[A-Z0-9★\-]+$/i);
      if (fracMatch) {
        cleanName = fracMatch[1].trim();
        cleanNumber = fracMatch[2].trim();
      } else {
        const hashMatch = input.match(/^(.+?)\s+#([A-Z0-9★\-]+)$/i);
        if (hashMatch) {
          cleanName = hashMatch[1].trim();
          cleanNumber = hashMatch[2].trim();
        } else {
          const numMatch = input.match(/^(.+?)\s+(\d+[A-Z★]?)$/i);
          if (numMatch) {
            cleanName = numMatch[1].trim();
            cleanNumber = numMatch[2].trim();
          }
        }
      }
    }
  }

  if (cleanNumber) {
    cleanNumber = cleanNumber.replace(/^#/, '').split('/')[0].trim();
  }

  return { name: cleanName, number: cleanNumber, set: cleanSet };
}

// Search filters a provider can apply itself. Only Riftbound's does today
// (domain, card type, rarity, supertype); the others ignore the option.
const pickFilters = (query) => {
  const out = {};
  for (const key of ['domain', 'type', 'rarity', 'supertype']) {
    const v = query[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 40);
  }
  return out;
};

async function searchCards(req, res) {
  const query = req.method === 'POST' ? { ...req.query, ...req.body } : req.query;
  const { name: rawName, number: rawNumber, set: rawSet, scope = 'database', game = 'pokemon', lang, prints, q, image, cropped, embedding } = query;
  const { name, number, set } = normalizeSearchParams({ name: rawName, number: rawNumber, set: rawSet, q });
  // SQLite refuses a LIKE pattern over 50,000 bytes, so a pasted wall of text
  // failed as a 500 once the cache had rows to compare. No card name or set list
  // comes anywhere near this.
  if ([name, number, set].some(v => v.length > 1000)) {
    return res.status(400).json({ error: 'That search is too long' });
  }
  // 1-based page over `limit`-sized pages. 250 is the pokemontcg.io ceiling and
  // a sane cap on how much one Scryfall search will page through per request.
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(250, Math.max(1, parseInt(query.limit, 10) || 60));
  // An unknown game used to fall through to a Pokémon search.
  if (!games.isGame(game)) return res.status(400).json({ error: 'Invalid game' });
  try {
    // Every provider takes the same options object and ignores what does not
    // apply to it, so there is one call here rather than a branch per provider.
    const api = await cardApi.apiForGame(game, lang);
    // A registered game whose provider this build cannot load answers like an
    // unknown one, not with a 500 from calling into nothing.
    if (!api) return res.status(400).json({ error: `No card source for game ${game}` });
    // Magic takes Scryfall syntax in the name box (t:creature c:g cmc<=3). It is
    // searched intact, so the name/number splitting above is for plain names only;
    // the number and set fields still apply.
    const syntax = game === 'mtg' ? await scryfallSyntax.forSearch(rawName || q, { prints, image }) : null;
    const fields = syntax ? { ...normalizeSearchParams({ number: rawNumber, set: rawSet }), syntax } : { name, number, set };
    let { cards, total, pending } = await api.searchCards({
      ...fields, scope, userId: req.user.id, lang,
      apiKey: req.user.tcg_api_key, allPrints: prints === '1', page, limit,
      filters: pickFilters(query),
    });

    // When an image from a camera scan is attached, score each candidate card
    // against the scan's visual embedding and sort by similarity descending.
    // Or with the embedding itself, when the client ran milo on the photo (see
    // scan-match below).
    const scanEmbedding = toEmbedding(embedding);
    if (scanEmbedding && Array.isArray(cards) && cards.length > 0) {
      const langName = languages.toName(lang);
      if (cvScan.isBuilt(game, langName)) {
        cards = await cvScan.scoreCards(null, game, cards, { lang: langName, embedding: scanEmbedding });
      }
    } else if (image && Array.isArray(cards) && cards.length > 0) {
      const base64 = typeof image === 'string' ? image.replace(/^data:image\/\w+;base64,/, '') : '';
      if (base64) {
        const buf = Buffer.from(base64, 'base64');
        const langName = languages.toName(lang);
        if (cvScan.isBuilt(game, langName)) {
          cards = await cvScan.scoreCards(buf, game, cards, { lang: langName, cropped: !!cropped });
        }
      }
    }

    await attachOwnedQty(cards, req.user.id);
    // Header, not the body: every existing caller expects a bare array here.
    // X-Catalogue-Pending: the game's card list is still being written in the
    // background (a TCGplayer-catalogue game's first use on a phone,
    // tcgcsvGameApi.ensureCatalogue), so an empty answer is not "no such card".
    const exposed = [];
    if (total != null) {
      res.set('X-Total-Count', String(total));
      exposed.push('X-Total-Count');
    }
    if (pending) {
      res.set('X-Catalogue-Pending', '1');
      exposed.push('X-Catalogue-Pending');
    }
    if (exposed.length) res.set('Access-Control-Expose-Headers', exposed.join(', '));
    res.json(cards);
  } catch (error) {
    // A query that cannot be read (or that Scryfall refused) is the user's to
    // fix: say what is wrong with it rather than "Search failed".
    const syntaxProblem = scryfallSyntax.errorBody(error);
    if (syntaxProblem) return res.status(400).json(syntaxProblem);
    console.error(error);
    if (error.message === 'INVALID_API_KEY') {
      return res.status(403).json({ error: "pokemontcg.io didn't accept your key. Check it in Settings." });
    }
    if (error.message === 'RATE_LIMIT_EXCEEDED') {
      return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.', code: 'rate_limited' });
    }
    if (['POKEMONTCGAPI_KEY_REQUIRED', 'POKEMONTCGAPI_KEY_INVALID'].includes(error.message)) {
      return res.status(503).json({ error: 'An admin has to set a working POKEMONTCGAPI_KEY on the server' });
    }
    if (error.message === 'UPSTREAM_UNAVAILABLE') {
      return res.status(503).json({ error: "The card database isn't responding. Try again in a minute.", code: 'provider_unavailable' });
    }
    res.status(500).json({ error: 'Search failed' });
  }
}

// 1a2. Identify a graded slab from the cert number printed on its label.
//
// Returns the cert AND the cards it may be of, the likeliest first — it adds none.
// PSA labels a card as 'CHARIZARD-HOLO' with year 1999 and brand 'POKEMON GAME',
// which names a card without identifying a printing: that name+number exists in
// Base Set, Base Set 2 and a dozen reprints. `best` is the one the label's year and
// brand point to (utils/slabLabel.js), or null; the client shows it to be confirmed,
// and then adds through POST /collection as usual with grader/grade/cert_number
// filled in. `language` is the card's, where the label names one; `held` is the copy
// with this number if the user has it already; and `unanswered` says that the cards
// could not be asked for: there may be some.
//
// GET, and cheap on a repeat: psaApi caches every cert permanently, so re-checking
// a number costs no quota and works with no token configured.
// Path is spelled in full because this router mounts at /api, not at /api/collection
// — every route here carries its own complete path (see '/search' above).
const lookupCert = route("Couldn't look up that cert number", async (req, res) => {
  const cert = await psaApi.lookupCert(req.params.certNumber, req.user.psa_api_token || '');
  // Which game to search is read off PSA's own brand/category text. Unknown means
  // unknown — PSA grades sports cards and tickets too, and guessing 'pokemon' for
  // a 1986 Fleer basketball card would return nonsense candidates rather than an
  // honest empty list.
  const game = games.gameOfPsaBrand(`${cert.brand || ''} ${cert.category || ''}`);
  const lang = game && languageOnLabel(cert.brand);
  const language = lang && languages.isLanguageSupported(game, lang) ? languages.toName(lang) : null;
  let found = { cards: [], best: null };
  let unanswered = false;
  try {
    found = await cardsOnLabel(cert, game, language, req.user);
  } catch (error) {
    // What PSA said still stands, and the card can be found by hand.
    console.error('cert lookup, cards:', error.message);
    unanswered = true;
  }
  const held = await db.get(`SELECT id FROM collection WHERE user_id = ? AND grader = ? AND cert_number = ?`,
    [req.user.id, cert.grader, cert.cert_number]);
  res.json({ cert, game, language, candidates: found.cards, best: found.best, held: held ? held.id : null, unanswered });
});

// The most cards to choose from that are sent.
const MOST_CANDIDATES = 24;
// Pokémon cards in these languages come in sets of their own: the English card with the
// same name and number is another one.
const OWN_SETS = ['ja', 'ko', 'zh-tw', 'zh-cn'];

// The cards a cert's label may name: by its name, and by its number where it has one,
// the single strongest discriminator between printings of the same name.
async function cardsOnLabel(cert, game, language, user) {
  const name = game && psaApi.searchableName(cert.subject);
  if (!name) return { cards: [], best: null };
  const number = cert.card_number || '';
  const own = game === 'pokemon' && language && OWN_SETS.includes(languages.toCode(language)) ? languages.toCode(language) : null;
  const api = await cardApi.apiForGame(game, own);
  // The source itself and not what is cached of it: the cached Charizard with this number
  // need not be the only one. A number is matched after the asking, so it takes them all.
  const search = async (words) => (words ? (await api.searchCards({
    name: words, number, userId: user.id, apiKey: user.tcg_api_key, allPrints: true,
    scope: 'internet', limit: number ? 250 : 60, ...(own ? { lang: own } : {}),
  })).cards || [] : []);
  // A label is in English whatever the card is in, so there the Pokémon's own name is
  // looked for. 'MEWTWO GX' is called Mewtwo-GX: its first word and its number find it.
  let cards = await search(own ? pokemonIn(name, own) : name);
  const [first] = name.split(/[\s-]/);
  if (!own && !cards.length && number && first.length > 2 && first !== name) cards = await search(first);
  if (!cards.length) return { cards, best: null };

  const ids = [...new Set(cards.map(card => card.set_id).filter(Boolean))];
  const rows = await db.all(`SELECT id, release_date, ptcgo_code FROM sets WHERE game = ? AND id IN (SELECT value FROM json_each(?))`,
    [game, JSON.stringify([...ids, ...ids.map(id => `${game}-${id}`)])]);
  const sets = new Map(rows.map(row => [games.bareSetId(row.id), { date: row.release_date || '', code: row.ptcgo_code || '' }]));
  const told = byLabel(cert, cards.map(card => {
    const whole = { ...card, game: card.game || game };
    return { ...whole, ...briefFields(whole) };
  }), sets);
  told.cards = told.cards.slice(0, MOST_CANDIDATES);
  await attachOwnedQty(told.cards, user.id);
  return told;
}

// 2b. Localize card to a specific language printing
async function cardPrinting(req, res) {
  try {
    const cardId = req.params.id;
    const targetLang = req.query.lang;
    const game = req.query.game;
    if (!targetLang) {
      return res.status(400).json({ error: 'lang query parameter is required' });
    }

    const cached = () => db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
    let card = await cached();
    if (!card) {
      card = await cardApi.getCardById(cardId, { game, tcgApiKey: req.user?.tcg_api_key });
    } else if (briefFields(card)) {
      await cardApi.hydrate(cardId);
      card = await cached();
    }
    if (!card) {
      return res.status(404).json({ error: `Couldn't find card ${cardId}` });
    }

    const localized = await cardApi.printingInLanguage(card, targetLang);
    if (localized) {
      const learned = await tcgdexApi.learnEnglishName(localized);
      return res.status(200).json(learned || localized);
    }

    // Fallback: if no distinct localized printing exists, return the card with the target language tag
    res.status(200).json({ ...card, language: languages.toName(targetLang) });
  } catch (error) {
    console.error('Error fetching card localized printing:', error);
    res.status(500).json({ error: "Couldn't load the printings" });
  }
}

function register(router) {
  router.all('/search', searchLimiter, searchCards);
  router.get('/collection/cert/:certNumber', searchLimiter, lookupCert);
  // It asks the card provider for the printing, so it shares search's budget: a
  // read-only API key could otherwise drive provider calls without any limit.
  router.get('/cards/:id/printing', searchLimiter, cardPrinting);
}

module.exports = { register, normalizeSearchParams };
