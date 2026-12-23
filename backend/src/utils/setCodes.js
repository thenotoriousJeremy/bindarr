// The short code printed on a Pokémon card, OBF in the corner of one from Obsidian
// Flames: what a deck list from Pokémon TCG Live names a set by, and what people type.
//
// TCGdex's list of sets does not carry it, only its answer about one set does
// (`abbreviation.official`), and asking for all of them again to learn a code that
// never changes is some 220 requests per install. So the codes of the sets known when
// this was made (2026-12-22) are in pokemonSetCodes.json, by TCGdex's id, and a set
// released since brings its own with its date (tcgdexApi.fetchAndCacheSets). A second
// code there is the one Pokémon TCG Online used where it was another (EPO for EP).
const CODES = require('./pokemonSetCodes.json');

const codesOf = (id) => (CODES[id] ? CODES[id].split(' ') : []);

// "SHF:SV", "SHF-SV" and "shfsv" are one code.
const plain = (code) => String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Which of `sets` (rows with an id and maybe a ptcgo_code) a code means, or null: the one
// that has it printed, before one only Pokémon TCG Online called so. A code two sets
// share answers nothing. The card's number settles which part of a set is meant: LOR
// TG05 is in Lost Origin's Trainer Gallery, "LOR:TG", a set of its own here.
function byCode(sets) {
  const printed = new Map();
  const online = new Map();
  const put = (map, code, set) => { if (plain(code)) map.set(plain(code), map.has(plain(code)) && map.get(plain(code)) !== set ? null : set); };
  for (const set of sets || []) {
    const [own, ...others] = codesOf(set.id);
    put(printed, set.ptcgo_code || own, set);
    for (const code of others) put(online, code, set);
  }
  const find = (key) => (printed.has(key) ? printed.get(key) : online.get(key)) || null;
  return (code, number = '') => {
    const [part] = /^[a-z]+/i.exec(String(number)) || [];
    return (part && plain(code) && find(plain(code) + plain(part))) || find(plain(code));
  };
}

module.exports = { codesOf, byCode };
