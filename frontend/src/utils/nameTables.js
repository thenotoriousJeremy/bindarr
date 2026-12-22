// The two card-name tables, in a module of their own so that nameDictionaries.js
// can fetch them, together, the first time something asks.
//
// Imported here and not with import() over there: Node needs `with { type: 'json' }`
// and the dev server removes it only from a plain import. Left on an import(), the
// browser refuses the table, because the dev server sends it as JavaScript.
import pokemon from '../../../shared/pokemonTranslations.json' with { type: 'json' };
import lorcana from '../../../shared/lorcanaTranslations.json' with { type: 'json' };

export default { pokemon, lorcana };
