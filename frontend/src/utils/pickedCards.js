// Copies to add ({ card_id, condition, printing, language }) as POST
// /collection/bulk-add requests, each of one condition, finish and language.
export function pickedBatches(copies, size = 50) {
  const groups = new Map();
  for (const { card_id: id, condition, printing, language } of copies) {
    const key = [condition, printing, language].join('|');
    if (!groups.has(key)) groups.set(key, { condition, printing, language, card_ids: [] });
    groups.get(key).card_ids.push(id);
  }
  return [...groups.values()].flatMap(({ card_ids: ids, ...same }) => (
    Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ({ ...same, card_ids: ids.slice(i * size, (i + 1) * size) }))
  ));
}
