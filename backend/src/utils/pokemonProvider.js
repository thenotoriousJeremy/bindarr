// Which Pokémon provider serves a given language. The ONLY place that decides.
//
// This exists because the decision was made inline at five separate call sites and
// four of them got it wrong the same way — by branching on the LANGUAGE:
//
//   if (lang === 'en') pokemontcg.io else TCGdex
//
// That reads as obviously correct, because pokemontcg.io really is English-only.
// The half it misses is that TCGdex serves English too, and when it is the
// selected provider it is the one that built the data. The two number the same
// sets differently — TCGdex sv01 / swsh10.5 / me01 against pokemontcg.io
// sv1 / pgo / me1 — so a language-based branch sends TCGdex set ids to a provider
// that has never heard of them. The failures were quiet and varied:
//
//   · setCatalogue     — 91 of 218 sets showed a bare code, no year, no card count
//   · buildSet caching — 21,828 rows cached with no image_url and no number, so a
//                        scan matched, added the card, and displayed nothing
//   · /api/search      — exact set+number found nothing, the client retried by
//                        name, and returned an unrelated printing of the card
//   · previewSet       — asked pokemontcg.io to count a set it does not have
//
// None of them threw. Each produced plausible-looking output that was wrong in a
// different place, which is why they were found one at a time over hours.
//
// So the rule lives here once. Call sites ask; they do not decide.
const db = require('../db');
const languages = require('./languages');

const TCGDEX = 'tcgdex';
const POKEMONTCG = 'pokemontcg';
const POKEMONTCGAPI = 'pokemontcgapi';

// pokemontcg.io is retired by its operator on this date (00:00 UTC). From then on
// nothing here may ask it anything, whatever app_settings says.
const POKEMONTCG_SUNSET = '2027-03-01';
const SUNSET_AT = Date.parse(`${POKEMONTCG_SUNSET}T00:00:00Z`);

// The time, in one place a test can move: the closing is a date, and every check of
// it has to answer the same way.
const clock = { now: () => Date.now() };
const pokemontcgClosed = (now = clock.now()) => now >= SUNSET_AT;

// The rule itself, pure and synchronous so it can be tested without a database.
//
// Language is a VETO, not the choice: pokemontcg.io genuinely has no non-English
// cards, so its non-English requests use TCGdex. For
// English, the setting decides — and the setting is what built the indexes, the
// caches and the set lists, so following it is what keeps them consistent.
function decide(setting, lang, now = clock.now()) {
  // Opt-in only. Other languages keep TCGdex because translating a Western
  // card's name does not supply that language's physical printing or artwork.
  if (setting === POKEMONTCGAPI && ['en', 'ja', 'zh-cn'].includes(languages.toCode(lang))) return POKEMONTCGAPI;
  if (!languages.isEnglish(lang)) return TCGDEX;
  // pokemontcg.io only when an install explicitly holds it: the upgrade pin in db.js
  // writes 'pokemontcg' for installs whose data is numbered by it. Anything else —
  // missing, unreadable, a typo — is TCGdex, the default for every new install and
  // the provider that outlives pokemontcg.io's shutdown (POKEMONTCG_SUNSET).
  return setting === POKEMONTCG && !pokemontcgClosed(now) ? POKEMONTCG : TCGDEX;
}

// The configured Pokémon provider. Unreadable settings fall back to TCGdex, the
// column default since 1.8: pokemontcg.io closed new key registrations and stops
// serving on POKEMONTCG_SUNSET, so it is never chosen by accident.
async function configured(now = clock.now()) {
  try {
    const row = await db.get(`SELECT pokemon_provider FROM app_settings WHERE id = 1`);
    if (row?.pokemon_provider === POKEMONTCGAPI) return POKEMONTCGAPI;
    return decide(row?.pokemon_provider, 'en', now);
  } catch {
    return TCGDEX;
  }
}

async function providerFor(lang, now = clock.now()) {
  return decide(await configured(now), lang, now);
}

// The form nearly every call site wants: "am I talking to TCGdex?"
async function usesTcgdex(lang) {
  return (await providerFor(lang)) === TCGDEX;
}

// The boot warning, as a value rather than a side effect, so the two things
// that are easy to get wrong can be tested: it must be silent for installs the
// deprecation does not apply to, and silent again once the date has passed —
// after that it is not a warning, it is an explanation, and the provider's own
// errors give a better one than a line at startup can.
//
// Returns null when there is nothing to say.
function sunsetNotice(provider, now = clock.now()) {
  if (provider !== POKEMONTCG || pokemontcgClosed(now)) return null;
  const days = Math.ceil((SUNSET_AT - now) / 86400000);
  return `Pokémon provider is pokemontcg.io, which stops serving on ${POKEMONTCG_SUNSET} (${days} days).`
    + ' New API keys can no longer be registered. Switch to TCGdex in People and server → Instance Settings,'
    + ' or Bindarr switches on that date by itself; it needs no key, and cards already cached keep working.';
}

// Resolve policy to a client here as well, so a third provider cannot silently
// fall through an old two-way ternary at a search or set-sync call site.
//
// Every client returned here has searchCards, getCardById, fetchAndCacheSets,
// updateCollectionPrices and listSets. pokemontcg.io's
// listSets exists only to throw an explicit error, since that provider never had
// a set listing in this shape and is being retired; callers that need one
// (catalog.claimedFor, catalog.listLanguages) already route around it and catch.
async function apiFor(lang) {
  return clientFor(await providerFor(lang));
}

// What a change of provider sets in motion, whoever made it (Settings, or the
// switch away from pokemontcg.io): the two number the same sets differently, so
// the set list, the sort cache and the TCGplayer product map are rebuilt.
async function followProviderSwitch() {
  // First, and apart from the rest: Bindarr's Pokémon scan catalog is keyed by
  // TCGdex ids, so it goes on with TCGdex and off without, whether or not the
  // provider below can be reached. Local work only (state files).
  await require('../catalogReleases').applyProvider().catch((e) => {
    console.error(`Provider switch: the Pokémon scan catalog could not follow: ${e.message}`);
  });
  try {
    // Through the exports, so a test can stand in for the provider.
    const source = await module.exports.apiFor('en');
    await source.fetchAndCacheSets(true);
    await require('./compartmentSort').loadSetsCache(db);
    require('../tcgplayerCatalog').start();
  } catch (e) {
    console.error(`Provider switch follow-up failed: ${e.message}`);
  }
}

function clientFor(provider) {
  if (provider === POKEMONTCGAPI) return require('../pokemontcgapi');
  return provider === TCGDEX ? require('../tcgdexApi') : require('../tcgApi');
}

// Where the one-off id migration (pokemonMigration.js) re-keys pokemontcg.io cards.
// Never pokemontcg.io itself, which is what is being left: an install still set to
// it moves to TCGdex, a new install's default, and one already on pokemontcgapi.com
// stays there. English, because pokemontcg.io never held anything else.
function migrationTarget(setting) {
  return decide(setting === POKEMONTCGAPI ? POKEMONTCGAPI : TCGDEX, 'en');
}

module.exports = {
  decide, configured, providerFor, usesTcgdex, apiFor, clientFor, migrationTarget, followProviderSwitch,
  sunsetNotice, pokemontcgClosed, clock, POKEMONTCG_SUNSET, TCGDEX, POKEMONTCG, POKEMONTCGAPI,
};
