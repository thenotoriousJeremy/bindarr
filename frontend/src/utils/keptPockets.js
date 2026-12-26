// Which collector number each pocket of a binder with fixed slots is kept for
// (locations.fixed_slots: [{ set_id, start_slot, max_number, lang? }], slots counted across the
// whole binder). A range runs to its last number, to where the next one starts, or to the
// end of the binder. { sets, langs, pockets: [{ page, pocket, set, number }] }, `page` the
// compartment's id and `pocket` 0-based.
export function pocketNumbers(location, compartments) {
  let ranges = location?.fixed_slots || [];
  if (typeof ranges === 'string') { try { ranges = JSON.parse(ranges); } catch { ranges = []; } }
  ranges = (Array.isArray(ranges) ? ranges : []).filter(r => r?.set_id)
    .map(r => ({ set: r.set_id, start: Number(r.start_slot) || 1, max: Number(r.max_number) || Infinity, lang: r.lang || 'en' }))
    .sort((a, b) => a.start - b.start);
  const pockets = [];
  let slot = 0;
  for (const page of ranges.length ? compartments : []) {
    for (let pocket = 0; pocket < page.capacity; pocket++) {
      slot += 1;
      const range = ranges.filter(r => r.start <= slot).pop();
      const number = range && slot - range.start + 1;
      if (range && number <= range.max) pockets.push({ page: page.id, pocket, set: range.set, number });
    }
  }
  return {
    sets: [...new Set(ranges.map(r => r.set))],
    langs: Object.fromEntries(ranges.map(r => [r.set, r.lang])),
    pockets,
  };
}
