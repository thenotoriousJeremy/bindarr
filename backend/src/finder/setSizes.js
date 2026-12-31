// How many cards the sets of other languages say they have: the 193 in 059/193 on a
// Japanese card. The set list here (the sets table) is the English one, and a Japanese set
// has a code and a size of its own, so without this a number typed as it is printed finds
// English cards only.
//
// TCGdex lists the sizes with a language's sets, one request, made in the background
// for the languages this install has cards in and again every few days.
'use strict';
const db = require('../db');
const languages = require('../utils/languages');
const pokemonProvider = require('../utils/pokemonProvider');
const { start } = require('../utils/backgroundWork');

const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

// Languages whose sets are not the English ones translated.
const OWN_SETS = ['ja', 'ko', 'zh-tw', 'zh-cn'];
// Traditional Chinese sets are Japan's, code and number, and TCGdex lacks the newest.
const SAME_SETS = { 'Chinese (Traditional)': 'Japanese' };

const plain = (id) => String(id).toLowerCase().replace(/^tcgp-[a-z]{2}(?:-[a-z]{2})?-/, '');

// { language: Map(set -> size) }
async function read() {
  const sizes = new Map();
  for (const r of await db.all(`SELECT language, set_id, printed FROM card_name_set_sizes WHERE game = 'pokemon'`)) {
    if (!sizes.has(r.language)) sizes.set(r.language, new Map());
    sizes.get(r.language).set(r.set_id, r.printed);
  }
  return sizes;
}

const sizeOf = (sizes, language, set) => sizes.get(language)?.get(plain(set)) ?? sizes.get(SAME_SETS[language])?.get(plain(set)) ?? null;

async function fetchSizes(code) {
  const rows = (await require('../tcgdexApi').listSets(code)).filter(s => s.printed_total > 0)
    .map(s => [String(s.id).toLowerCase(), s.printed_total]);
  if (!rows.length) return false;
  const language = languages.toName(code);
  await db.withTransaction(async () => {
    await db.run(`DELETE FROM card_name_set_sizes WHERE game = 'pokemon' AND language = ?`, [language]);
    await db.run(
      `INSERT OR REPLACE INTO card_name_set_sizes (game, language, set_id, printed)
       SELECT 'pokemon', ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`, [language, JSON.stringify(rows)]
    );
  });
  return true;
}

const tried = new Map(); // code -> when
let job = null;

// Has the sizes fetched that are missing or old, without waiting for them; `done` is
// called when there are new ones. `present`: the languages there are cards in.
function ensure(present, done) {
  if (job) return;
  const now = Date.now();
  const needed = new Set([...present].flatMap(name => [name, SAME_SETS[name]]));
  const codes = OWN_SETS.filter(code => needed.has(languages.toName(code)) && now - (tried.get(code) || 0) > RETRY_MS);
  if (!codes.length) return;
  for (const code of codes) tried.set(code, now);
  job = start('set sizes', async () => {
    let fresh = false;
    for (const code of codes) {
      if (!(await pokemonProvider.usesTcgdex(code))) continue;
      const row = await db.get(
        `SELECT 1 FROM card_name_set_sizes WHERE game = 'pokemon' AND language = ? AND fetched_at > datetime('now', ?) LIMIT 1`,
        [languages.toName(code), `-${STALE_MS / 1000} seconds`]
      );
      if (row) continue;
      try {
        if (await fetchSizes(code)) fresh = true;
      } catch (e) {
        console.warn(`Search: could not fetch the set sizes (${code}): ${e.message}`);
      }
    }
    if (fresh) done();
  }).catch(e => console.warn(`Search: could not keep the set sizes: ${e.message}`)).finally(() => { job = null; });
}

// For tests.
const settled = async () => { await job; };

module.exports = { read, sizeOf, ensure, settled };
