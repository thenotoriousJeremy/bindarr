// pokemontcg.io closing (pokemonProvider.POKEMONTCG_SUNSET), for an install still
// set to it: from that date Bindarr uses TCGdex whatever is stored, and this makes
// the stored setting say so, once, the way an admin changing it would.
//
// Runs at boot and on the server's schedule (the phone: at launch and hourly), so
// an install that was off on the day switches when it next starts. It renumbers
// nothing: cards keep their ids until the admin migrates them (pokemonMigration.js).
// This file goes when the pokemontcg.io code does.
const db = require('../db');
const pokemonProvider = require('./pokemonProvider');
const backgroundWork = require('./backgroundWork');

// The record that Bindarr made the switch, and when. A job_runs row no scheduled
// job is named after, so nothing rewrites it.
const RECORD = 'pokemontcg-auto-switch';

// The version of the TCGCSV data that pictures were last looked for in. The same
// version would only find the same ones again, every hour.
let picturedWith;

async function switchedAt() {
  try {
    const row = await db.get(`SELECT last_run_at FROM job_runs WHERE name = ?`, [RECORD]);
    return row ? row.last_run_at : null;
  } catch {
    return null;
  }
}

// True when this call made the switch. Setting and record are written together, and
// the setting then no longer matches, so it happens once.
async function switchProvider(now) {
  return db.withTransaction(async () => {
    const r = await db.run(`UPDATE app_settings SET pokemon_provider = 'tcgdex' WHERE id = 1 AND pokemon_provider = 'pokemontcg'`);
    if (!r.changes) return false;
    await db.run(`INSERT OR REPLACE INTO job_runs (name, last_run_at, last_status) VALUES (?, ?, 'ok')`,
      [RECORD, new Date(now).toISOString()]);
    return true;
  });
}

// Nothing before the date. After it: switch if still set to pokemontcg.io, and give
// cards whose pictures were there TCGplayer's (again on later runs, as the price
// sync places more of them).
async function afterPokemontcgCloses(now = pokemonProvider.clock.now()) {
  if (!pokemonProvider.pokemontcgClosed(now)) return { switched: false, pictures: 0 };
  const switched = await switchProvider(now);
  if (switched) {
    console.warn(`pokemontcg.io closed on ${pokemonProvider.POKEMONTCG_SUNSET}: Pokémon card data now comes from TCGdex.`
      + ' Card numbers are unchanged; People and server → pokemontcg.io migration renumbers them when you choose to.');
    require('../notify').emit({ type: 'pokemontcg_closed' });
    // Not waited for: it downloads set lists, and boot must not wait on TCGdex.
    backgroundWork.start('Pokémon provider switch', pokemonProvider.followProviderSwitch);
  }
  return { switched, pictures: await replacePictures() };
}

// Never throws: pictures are an addition, and the start-up steps and jobs that come
// after this one have to run without them.
async function replacePictures() {
  try {
    const version = await require('../tcgcsvApi').currentVersion();
    if (version === picturedWith) return 0;
    const pictures = await require('../pokemonTcgplayer').replacePokemontcgArt();
    picturedWith = version;
    if (pictures) console.log(`pokemontcg.io has closed: ${pictures} card picture(s) now come from TCGplayer.`);
    return pictures;
  } catch (err) {
    console.warn(`pokemontcg.io has closed: its card pictures could not be replaced yet: ${err.message}`);
    return 0;
  }
}

module.exports = { afterPokemontcgCloses, switchedAt };
