// Words that have no place in what friends show each other: a name, a note, the name of a
// binder. Only for text somebody typed. The names of real cards are never looked at, so
// no card can be mistaken for one.
//
// What an account here writes is refused with a sentence that says so. What a friend's
// Bindarr sends is shown with the word starred out, since it may run another version, or
// none of this. It is a net with holes, as every list of words is: hiding, reporting and
// blocking are for what gets through, and for pictures.
'use strict';

const { DataSet, RegExpMatcher, TextCensor, asteriskCensorStrategy, englishDataset, englishRecommendedTransformers } = require('obscenity');

// Found inside ordinary words and names (Dickson, Analise, Oceanus, Rappelling), or ordinary
// themselves (Hooker; retard, which is late in French). The clear ones are whole words below.
const IN_NAMES = new Set(['dick', 'dyke', 'anal', 'cum', 'tit', 'arse', 'bastard', 'ass', 'cock', 'kike', 'prick', 'semen', 'pussy', 'negro', 'boob', 'anus', 'rape', 'sex', 'bestiality', 'abo', 'africoon', 'hooker', 'incest', 'retard', 'scat', 'spastic']);
const english = new RegExpMatcher({
  ...new DataSet().addAll(englishDataset).removePhrasesIf(phrase => IN_NAMES.has(phrase.metadata?.originalWord)).build(),
  ...englishRecommendedTransformers,
  whitelistedTerms: [...englishDataset.build().whitelistedTerms, 'traffick', 'fukuoka', 'shiitake', 'mishit', 'shital', 'dikshit', 'penistone'],
});
// Its rule for f*** takes the "Fu" of Kung Fu too.
const isFu = (text, { startIndex, endIndex }) => /^fu$/i.test(text.slice(startIndex, endIndex + 1));
const censor = new TextCensor().setStrategy(asteriskCensorStrategy());

// Whole words, without accents. Not here because they are ordinary words or names too: negro
// (black, in three languages), Kike (Enrique), cono (a cone).
const WORDS = new Set([
  'arsehole', 'asshole', 'dickhead', 'anus', 'rape', 'rapist', 'retarded', 'kikes', 'pussy', 'spic', 'spics', 'wetback', 'chink', 'chinks', 'gook', 'gooks', 'paki', 'pakis', 'tranny', 'trannies',
  'arschloch', 'fotze', 'fotzen', 'hurensohn', 'hurensohne', 'missgeburt', 'schlampe', 'schwuchtel', 'wichser', 'kanake', 'kanaken', 'neger', 'hure', 'huren', 'ficken', 'ficker',
  'cabron', 'gilipollas', 'hijoputa', 'hijueputa', 'joder', 'maricon', 'maricones', 'pendejo', 'puta', 'putas', 'puto', 'putos', 'chinga', 'chingada', 'sudaca', 'sudacas',
  'connard', 'connards', 'connasse', 'encule', 'encules', 'enculer', 'pute', 'putes', 'salope', 'salopes', 'tapette', 'bougnoule',
  'cazzo', 'coglione', 'coglioni', 'frocio', 'froci', 'puttana', 'puttane', 'stronzo', 'stronza', 'stronzi', 'vaffanculo',
  'arrombado', 'buceta', 'caralho', 'cuzao', 'foder', 'porra', 'viado', 'viados',
]);
// Words only their accents tell from ordinary ones.
const ACCENTED = new Set(['coño', 'nègre', 'nègres']);
// Inside a word: languages that write without spaces, or bend a word at its ends. The Russian
// ones are held to the start, since колебания, ослаблять and психует have them in the middle.
const PARTS = [
  /^(?:на|по|за|до|ни|о|от|а)?ху[йеёяи]/u, /пизд/u, /^бля[дт]/u, /^(?:за|на|вы|от|объ|подъ|разъ|съ|у|про|до|по)?[её]ба[нтл]/u, /пид[оа]р/u, /мудак/u, /^сук[аиу]$/u, /долбо[её]б/u, /гандон/u,
  /死ね/u, /くたばれ/u, /まんこ/u, /ちん[こぽ]/u, /きちがい/u,
  /씨발/u, /^시발(?![점역])/u, /병신/u, /개새끼/u, /지랄/u, /^ㅅㅂ$/u, /좆/u,
  /傻[逼屄]/u, /(?<!体)操你/u, /肏/u, /他[妈媽]的/u, /(?<![过過])去死/u, /草泥[马馬]/u, /[干幹]你娘/u, /支那/u,
].map(part => new RegExp(part, 'giu'));

const LETTERS = /[\p{L}\p{M}]+/gu;
const plain = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stars = (text) => '*'.repeat([...text].length);

const own = (text) => text.replace(LETTERS, (word) => {
  if (WORDS.has(plain(word)) || ACCENTED.has(word.normalize('NFC').toLowerCase())) return stars(word);
  return PARTS.reduce((left, part) => left.replace(part, stars), word);
});
// The English list takes Cyrillic letters for the Latin ones they look like, and so finds
// English in Russian. It is only shown words with a Latin letter in them.
const latin = (text) => text.replace(LETTERS, word => (/\p{Script=Latin}/u.test(word) ? word : ' '.repeat(word.length)));

// The text with such words starred out, or as it was.
function masked(text) {
  if (!text) return text;
  const done = own(text);
  const found = english.getAllMatches(latin(done)).filter(match => !isFu(done, match));
  return found.length ? censor.applyTo(done, found) : done;
}
const offends = (text) => !!text && masked(text) !== text;

module.exports = { masked, offends };
