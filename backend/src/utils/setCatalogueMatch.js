// Join one provider's set list to another's.
//
// The scan-index panel lists the sets it can BUILD (setIndex.listAllSets) and
// decorates each with display metadata — name, release date, card count, logo —
// from the local `sets` table. For Pokémon that table is populated from
// pokemontcg.io (tcgApi.fetchAndCacheSets), but the buildable list comes from
// TCGdex whenever that provider is selected, and the two do not agree on ids:
//
//   TCGdex      pokemontcg.io
//   sv01        sv1              Scarlet & Violet
//   sv03.5      sv3pt5           151
//   swsh9.5tg   swsh9tg          Brilliant Stars Trainer Gallery
//   cel25cc     cel25c           Celebrations Classic Collection
//
// A bare normalized-id join therefore missed 91 of TCGdex's 218 English sets —
// every Scarlet & Violet release among them — and those rows rendered as a raw
// set code with no year and no card count, which reads as a broken catalogue
// rather than as two providers numbering their sets differently.
//
// Three keys, tried in order of how much they can be trusted:
//
//   1. normalized id   — punctuation and case removed. Exact, always right.
//   2. unpadded id     — leading zeros dropped from a digit run that follows a
//                        letter, so sv01 reaches sv1. Deliberately NOT a general
//                        zero strip: "2011bw" (McDonald's Collection 2011) would
//                        become "211bw" and could then collide with something
//                        unrelated.
//   3. normalized name — the last resort, and the one that recovers the ".5"
//                        sets whose ids diverge past repair (sv3pt5 vs sv035).
//
// Keys that more than one catalogue row claims are dropped rather than guessed
// at: a wrong join here silently shows one set's release date and card count
// under another set's name, which is worse than the blank it replaces.
// Diacritics are folded BEFORE the a-z filter, not stripped by it. Dropping the
// accent as an illegal character turns "Pokémon GO" into "pokmongo" while a
// provider spelling it "Pokemon GO" gives "pokemongo" — two keys for one set, and
// the join silently misses. Decomposing first makes both "pokemongo".
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

// Provider prefixes are not part of the set code.
const normId = (s) => fold(s).toLowerCase().replace(/^(mtg|lorcana|pokemontcgapi)-/, '').replace(/[^a-z0-9]/g, '');

// Only zeros sitting between a letter and a digit — see the note above.
const unpadId = (s) => normId(s).replace(/([a-z])0+(\d)/g, '$1$2');

const normName = (s) => fold(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// A collector number as every source can agree on it — the one rule for comparing
// numbers, which eight modules used to write for themselves, each a little
// differently. A key for comparison, never for display.
//
//   TCGplayer '004/165', pokemontcg.io '4', TCGdex '004'     -> '4'
//   'TG01' and 'TG1', 'SV001' and 'SV1', 'GG01' and 'gg1'    -> 'tg1', 'sv1', 'gg1'
//   '#4', ' 15_A1 ', '15A1'                                  -> '4', '15a1', '15a1'
//
// So: the part before a '/total', no '#', no separators or case, and no zeros
// padding a digit run, whether it starts the number or follows a letter. Letters
// and symbols are kept, never stripped: '28a' is not card 28, 'TG12' and 'SV12'
// are different cards of one set, and Unown '?' and '!' are cards too.
function numberKey(raw) {
  const head = fold(String(raw == null ? '' : raw)).toLowerCase().split('/')[0].trim().replace(/^#/, '');
  return head.replace(/[\s_.-]+/g, '').replace(/^0+(?=\d)/, '').replace(/([a-z])0+(?=\d)/g, '$1');
}

// Two numbers name the same card. A blank names nothing, so never matches.
const sameNumber = (a, b) => {
  const key = numberKey(a);
  return key !== '' && key === numberKey(b);
};

// A product or card name as TCGplayer and TCGdex both write it. TCGplayer appends
// the number to some names ('Meganium - 001'); `loose` also drops '(Delta Species)'
// and '[Staff]'.
const plainName = (s, loose = false) => {
  let name = String(s || '').replace(/☆/g, ' Star');
  if (loose) name = name.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();
  return normName(name.replace(/\s-\s[a-z]*\d+(\/[a-z]*\d+)?$/i, ''));
};
const only = (list) => (list.length === 1 ? list[0] : null);

// Which of the products sharing a card's number is the card, or null when that is
// not certain (a wrong price is worse than none). TCGplayer sells Poke Ball and
// Master Ball patterns, prereleases and staff stamps under the card's own number.
// The product with the card's exact name, else the one without a bracketed suffix
// when every other one is a version of it.
function productAtNumber(card, hits) {
  if (hits.length === 1) return hits[0];
  const name = plainName(card.name);
  const named = name ? hits.filter(p => plainName(p.name) === name) : [];
  if (named.length) return only(named);
  const plain = only(hits.filter(p => !/[([]/.test(p.name)));
  return plain && hits.every(p => plainName(p.name, true) === plainName(plain.name, true)) ? plain : null;
}

// Index `rows` (anything with .id and .name) under all three keys at once.
function index(rows, { idOf = (r) => r.id, nameOf = (r) => r.name } = {}) {
  const byId = new Map(), byUnpad = new Map(), byName = new Map();
  const clash = (map, key, row) => {
    if (!key) return;
    // A key already claimed by a DIFFERENT row is poisoned: null it so neither
    // row can win it, instead of letting insertion order decide.
    if (map.has(key) && map.get(key) !== row) map.set(key, null);
    else map.set(key, row);
  };
  for (const row of rows || []) {
    clash(byId, normId(idOf(row)), row);
    clash(byUnpad, unpadId(idOf(row)), row);
    clash(byName, normName(nameOf(row)), row);
  }
  return { byId, byUnpad, byName };
}

// Build a lookup over `rows`. The returned function takes the set code being
// listed plus, optionally, a name to fall back on, and returns the matching row
// or null.
function matcher(rows, opts) {
  const { byId, byUnpad, byName } = index(rows, opts);
  return function match(set, name) {
    return byId.get(normId(set))
      || byUnpad.get(unpadId(set))
      || (name ? byName.get(normName(name)) : null)
      || null;
  };
}

module.exports = { matcher, index, normId, unpadId, normName, fold, numberKey, sameNumber, plainName, productAtNumber };
