// The deck builder's "Browse collection": the user's own copies as one result per
// card. No imports, so the backend test can load it and hold the list request to
// the fields named here.

// The Collection screen's short form. The full one was more than twice the bytes,
// for columns the picker never reads.
export const ownedCardsUrl = (game) => `/api/collection?game=${game}&fields=grid`;

// Every field read from a row. One the short form stops sending would not break
// anything visibly, only make it quietly wrong, so both ends are tested.
export const PICKER_FIELDS = [
  'card_id', 'quantity',
  'name', 'printed_name', 'set_name', 'number', 'rarity',
  // The picture: its card back when there is none, and a card drawn on its side.
  'image_url', 'game', 'orientation',
  // The copy limit: basics, and a card that sets one of its own.
  'supertype', 'subtypes', 'oracle_text', 'attributes',
  'types', 'cmc',
];

// The list answers with one row per physical copy, where the search answers with
// one per card. Group them the same way, or two copies of a card would be two
// results and "owned" would read 1 on each.
export function groupOwnedCards(rows) {
  const byCardId = new Map();
  for (const row of rows) {
    const existing = byCardId.get(row.card_id);
    if (existing) {
      existing.owned_qty += row.quantity || 1;
      continue;
    }
    const card = { id: row.card_id, owned_qty: row.quantity || 1 };
    // `name` stays English, because the copy limit counts by it; printed_name is
    // what the picker shows.
    for (const field of PICKER_FIELDS) {
      if (field !== 'card_id' && field !== 'quantity') card[field] = row[field];
    }
    byCardId.set(row.card_id, card);
  }
  return Array.from(byCardId.values());
}
