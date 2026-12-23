// What a grading label says about which card it is of. A label is year, brand, name and
// number ('1999 POKEMON GAME', 'CHARIZARD-HOLO', '4'), which is a card but not a printing:
// two sets can have a Charizard with the number 4. What tells them apart is the set's code
// or name where the brand has it ('POKEMON JAPANESE SV2a-POKEMON 151'), and the year.

// Words PSA joins to a card's name that say how it was printed: 'CHARIZARD-HOLO',
// 'PIKACHU VMAX (SECRET)', 'BLASTOISE 1ST EDITION', 'FA/UMBREON VMAX'.
const FINISH = '(?:REV(?:ERSE)?\\.?\\s*)?(?:HOLO(?:FOIL)?|FOIL)|1ST\\s*ED(?:ITION|\\.)?|UNLIMITED|SHADOWLESS';
const HOW = `${FINISH}|SECRET(?:\\s*RARE)?|FULL\\s*ART|ALT(?:ERNATE)?\\s*ART|PROMO|RAINBOW|GOLD`;
const BEFORE = new RegExp(`^(?:FA|AA|SR|${HOW})\\s*/\\s*`, 'i');
const JOINED = new RegExp(`\\s*-\\s*(?:${FINISH})\\b.*$`, 'i');
const WORDS = new RegExp(`\\b(?:REVERSE|${HOW})\\b`, 'gi');

// The name of the card, as a search can find it.
const nameOnLabel = (subject) => String(subject || '')
  .replace(BEFORE, '')
  .replace(JOINED, '')
  .replace(/\([^)]*\)/g, ' ')
  .replace(WORDS, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// The language in a label's brand, as a code (utils/languages.js); null where it names
// none, as for an English card.
const LANGUAGES = [
  [/\bJAPANESE\b/i, 'ja'], [/\bKOREAN\b/i, 'ko'], [/\bS(?:IMPLIFIED|IMP\.?|\.)?[\s-]*CHINESE\b/i, 'zh-cn'], [/\bCHINESE\b/i, 'zh-tw'],
  [/\bGERMAN\b/i, 'de'], [/\bFRENCH\b/i, 'fr'], [/\bITALIAN\b/i, 'it'], [/\bSPANISH\b/i, 'es'], [/\bPORTUGUESE\b/i, 'pt'], [/\bRUSSIAN\b/i, 'ru'],
];
const languageOnLabel = (brand) => (LANGUAGES.find(([says]) => says.test(brand || '')) || [])[1] || null;

const wordsOf = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [];
// Words a set's name and any label of its game share.
const COMMON = new Set(['the', 'of', 'and', 'a', 'pokemon', 'magic', 'gathering']);

// These cards with the likeliest first, and the id of the one the label means, or null
// where it could as well be another. `sets` is a Map of set id -> { date, code }.
function byLabel(cert, cards, sets) {
  const brand = new Set(wordsOf(cert.brand));
  const label = new Set([...brand, ...wordsOf(cert.variety)]);
  const name = wordsOf(nameOnLabel(cert.subject)).join(' ');
  const year = Number((/\d{4}/.exec(cert.year) || [])[0]) || 0;
  const told = cards.map((card, i) => {
    const { date = '', code = '' } = sets.get(card.set_id) || {};
    const coded = [card.set_id, code].some(id => id && wordsOf(id).length === 1 && brand.has(wordsOf(id)[0]));
    const words = wordsOf(card.set_name).filter(w => !COMMON.has(w));
    const named = words.length ? words.filter(w => label.has(w)).length / words.length : 0;
    const same = !!name && wordsOf(card.name).join(' ') === name;
    const out = Number((/^\d{4}/.exec(date) || [])[0]) || 0;
    const then = !!year && out === year;
    return {
      card, i, same,
      sure: coded || (same && (named >= 0.5 || then)),
      // The year on a label is that of the copyright, which may be the one before.
      wrong: !!(year && out) && Math.abs(out - year) > 1,
      score: (same ? 4 : 0) + (coded ? 3 : 0) + 2 * named + (then ? 1 : 0),
    };
  }).sort((a, b) => b.score - a.score || a.i - b.i);
  const [first, second] = told;
  const alone = first && first.same && !first.wrong && (!second || !(second.same || second.sure));
  const ahead = first && first.sure && (!second || first.score - second.score >= 0.3);
  return { cards: told.map(one => one.card), best: alone || ahead ? first.card.id : null };
}

module.exports = { nameOnLabel, languageOnLabel, byLabel };
