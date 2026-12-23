// The orders a new binder or box is offered, as the sort rules they stand for. 'none'
// keeps each card where it is put.
const by = (...rules) => rules.map(([field, dir], i) => ({ id: String(i + 1), by: field, dir }));

export const SORT_PRESETS = {
  none: [],
  set: by(['set', 'asc'], ['number', 'asc']),
  number: by(['number', 'asc']),
  name: by(['name', 'asc']),
  type: by(['type', 'asc'], ['name', 'asc']),
  price: by(['price', 'desc']),
  newest: by(['added_at', 'desc']),
};

// The preset these rules are, or 'own'.
export const presetOf = (rules) => Object.keys(SORT_PRESETS).find(key => SORT_PRESETS[key].length === rules.length
  && SORT_PRESETS[key].every((rule, i) => rule.by === rules[i].by && rule.dir === rules[i].dir)) || 'own';
