// The search boxes that speak Scryfall syntax (t:creature c:g cmc<=3). What the
// syntax means lives in shared/scryfallQuery.mjs, which the backend loads too;
// this is the frontend's door to it, with the app's language table plugged in.
//
// Card search is Magic's alone: its callers check the game first, since c:g or
// t:creature mean nothing to the Pokémon or Lorcana catalogs. The collection
// filter also takes the collection's own keywords (cond:lp, is:trade, tag:, box:,
// added<30d...), which ask about the copy, so they answer for every game's rows.
import { looksLikeSyntax, parseQuery, compileFilter, QuerySyntaxError } from '../../../shared/scryfallQuery.mjs';
import { LANGUAGES } from './languages.js';

export { looksLikeSyntax };

const problemOf = (err) => ({ code: err.code, params: err.params, message: err.message });

// Search & Add: the problem with the box, or null when it holds a plain name or
// syntax that reads. Only the grammar is checked — Scryfall itself answers every
// keyword, so otag: or f:modern are fine here even though the collection cannot
// filter by them. The collection's own keywords (cond:, tag:...) are unknown
// here, as they are to Scryfall.
export function checkSearchSyntax(text) {
  if (!looksLikeSyntax(text)) return null;
  try {
    parseQuery(text);
    return null;
  } catch (err) {
    if (err instanceof QuerySyntaxError) return problemOf(err);
    throw err;
  }
}

// The collection filter: null for a plain search, which keeps the old name / set /
// number match. Otherwise { matches(row) } for syntax that the cached rows can
// answer, or { error, matches } where nothing matches and `error` says why — the
// screen shows that rather than an unexplained empty grid.
//
// The rows are the screen's copies, of any game, with stack_count, tag_names and
// location_name attached (what qty:, tag: and box: read). options.now is the
// moment added<30d counts back from; now unless a test fixes it.
export function compileCollectionFilter(text, options = {}) {
  if (!looksLikeSyntax(text)) return null;
  try {
    return { matches: compileFilter(text, { languages: LANGUAGES, collection: true, now: options.now }), error: null };
  } catch (err) {
    if (err instanceof QuerySyntaxError) return { matches: () => false, error: problemOf(err) };
    throw err;
  }
}

// A syntax problem in the user's language: syntax.err.<code>, falling back to the
// English text the parser (or the server's 400) carried.
export function syntaxErrorText(t, problem) {
  if (!problem) return '';
  const key = `syntax.err.${problem.code}`;
  const text = problem.code ? t(key, problem.params || {}) : key;
  return text === key ? (problem.message || problem.error || '') : text;
}
