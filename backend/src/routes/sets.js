const express = require('express');
const db = require('../db');
const languages = require('../utils/languages');
const { hiddenSets } = require('../utils/twinSets');
const { productImageUrl } = require('../utils/tcgcsvSlim');
const { route } = require('../utils/route');
const router = express.Router();

// Pokémon's sources have no symbol or logo for many sets, or name one that is not there.
// Their dearest card stands for them then, of those that have a picture; and TCGplayer's
// picture of it (card_spare_url), should the source name one that is not there either.
async function withPictures(sets, lang) {
  const language = languages.toName(lang);
  const pictures = new Map();
  for (const sql of [
    `SELECT LOWER(set_id) AS id, image_url, MIN(ref) AS first FROM card_name_list WHERE game = 'pokemon' AND language = ? AND COALESCE(image_url, '') <> '' GROUP BY LOWER(set_id)`,
    `SELECT LOWER(set_id) AS id, image_url, tcgplayer_product_id AS product, MAX(COALESCE(price_trend, 0)) AS most FROM card_cache WHERE game = 'pokemon' AND language = ? AND COALESCE(image_url, '') <> '' GROUP BY LOWER(set_id)`,
  ]) for (const row of await db.all(sql, [language])) pictures.set(row.id, row);
  return sets.map((s) => {
    const card = pictures.get(String(s.id).toLowerCase());
    return { ...s, card_url: card?.image_url || '', card_spare_url: card?.product ? productImageUrl(card.product) : '' };
  });
}

// Display names for the provider the `sets` table follows, for the Browse view's
// "TCGplayer lists N sets that TCGdex hasn't published yet".
const PROVIDER_NAMES = { tcgdex: 'TCGdex', pokemontcg: 'pokemontcg.io', pokemontcgapi: 'pokemontcgapi.com' };

// GET /api/sets/tcgplayer-unpublished?game=pokemon — Pokémon sets TCGplayer
// already lists that the configured provider has not published yet
// (tcgplayerCatalog.unpublishedSets). Read from the local TCGCSV cache, so it
// costs no request. Other games: an empty list — their providers publish a
// set ahead of its release, and TCGCSV is synced for their sealed product only.
router.get('/tcgplayer-unpublished', route("Couldn't load the missing sets", async (req, res) => {
  const game = req.query.game || 'pokemon';
  if (game !== 'pokemon') return res.json({ game, provider: null, count: 0, groups: [] });
  const provider = await require('../utils/pokemonProvider').providerFor('en');
  const groups = await require('../tcgplayerCatalog').unpublishedSets();
  res.json({ game, provider: PROVIDER_NAMES[provider] || provider, count: groups.length, groups });
}));

router.get('/', route("Couldn't load the sets", async (req, res) => {
  const { game, lang } = req.query;
  if (game === 'pokemon' && await require('../utils/pokemonProvider').providerFor(lang) === 'pokemontcgapi') {
    return res.json(await withPictures(await require('../pokemontcgapi').listSets(lang), lang));
  }
  // Non-English Pokémon sets are a different list entirely — Japan gets sets the
  // West never sees — and they are not in the `sets` table, which is keyed by id
  // alone while the same id exists in several languages. Ask TCGdex instead.
  if (game === 'pokemon' && !languages.isEnglish(lang)) {
    try {
      // Plus the sets TCGdex does not serve in this language, from TCGplayer
      // (Japanese: most of them). English ones are in the `sets` table already.
      // Brought up to date in the background; this list is what is cached now.
      const fallback = require('../pokemonTcgplayer');
      fallback.ensure(lang).catch(() => {});
      const sets = [...await require('../tcgdexApi').listSets(lang), ...await fallback.fallbackSets(lang)];
      return res.json(await withPictures(sets, lang));
    } catch (err) {
      console.error(`Failed to fetch ${lang} Pokémon sets from TCGdex:`, err.message);
      return res.json([]); // set autocomplete is a convenience; searching still works
    }
  }
  // Riftbound's sets arrive with its catalogue, which is fetched on first use —
  // opening the Riftbound search is a first use. Unreachable is not an error
  // here: the list is a convenience and searching still says what is wrong.
  // Then the sets RiftCodex lacks, written from the TCGCSV cache
  // (riftboundTcgplayer.js); a sync that has to bring them is not waited for.
  if (game === 'riftbound') {
    await require('../riftcodexApi').ensureCatalogue().catch(() => {});
    await require('../riftboundTcgplayer').ensure().catch(() => {});
  }
  // Marvel Champions' products arrive with its cards in the same way.
  if (game === 'champions') await require('../marvelcdbApi').ensureCatalogue().catch(() => {});
  // English Pokémon sets TCGdex lacks (World Championship decks, Prize Pack...)
  // are written into `sets` from TCGplayer, in the background: this list is
  // what is cached now, and opening Add Cards never waits on a download.
  if (game === 'pokemon') require('../pokemonTcgplayer').ensure('English').catch(() => {});
  // The TCGplayer-catalogue games build their set list from TCGCSV on first use.
  // On a phone that runs in the background, and the list below is what is cached
  // meanwhile; X-Catalogue-Pending tells the app to ask again (CardSearch).
  if (require('../tcgcsvGameApi').isTcgcsvGame(game)) {
    const catalogue = await require('../tcgcsvGameApi').ensureCatalogue(game).catch(() => null);
    if (catalogue && catalogue.pending) {
      res.set('X-Catalogue-Pending', '1');
      res.set('Access-Control-Expose-Headers', 'X-Catalogue-Pending');
    }
  }
  const where = game ? `WHERE game = ?` : '';
  const params = game ? [game] : [];
  const sets = await db.all(`
    SELECT id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url, game
    FROM sets
    ${where}
    ORDER BY release_date ASC
  `, params);
  // ?tree=1: parents only, each carrying its subsets. A Scryfall release is one
  // parent expansion plus a handful of child sets (tokens, art series, promos,
  // Commander decks) that each have their OWN set code, so a scan scoped to
  // "fdn" silently excludes every token in the box. The scanner's set filter
  // needs the family to offer them, and needs them separable so a user who is
  // not feeding tokens in can drop them. Opt-in because every other caller
  // wants the flat list it has always had.
  if (req.query.tree === '1' && game === 'mtg') {
    const { getMtgChildSetMap } = require('../cardSets');
    const childMap = await getMtgChildSetMap();
    const childCodes = new Set([...childMap.values()].flatMap(cs => cs.map(c => c.code)));
    const code = (s) => s.ptcgo_code || String(s.id || '').replace(/^mtg-/, '');
    return res.json(
      sets
        .filter(s => !childCodes.has(code(s)))
        .map(s => ({ ...s, children: childMap.get(code(s).toLowerCase().replace(/[^a-z0-9]/g, '')) || [] }))
    );
  }
  if (game !== 'pokemon') return res.json(sets);
  const hidden = await hiddenSets();
  res.json(await withPictures(sets.filter(s => !hidden.has(s.id)), 'en'));
}));

module.exports = router;
