// A binder that keeps each card in its pocket (sort_order 'custom'), from the
// client's side: which pocket a card goes in, and filing it there.
import { isBinderType } from './cardOptions.js';
import { ApiError, sendJson } from './request.js';

export const keepsPockets = (location) => !!location && isBinderType(location.type) && location.sort_order === 'custom';

const pocketOf = (card) => Math.floor((card.position || 0) / 1000);
const stackOf = (card) => `${card.card_id}|${card.printing || 'Normal'}|${card.language || 'English'}`;

// The pocket `card` goes in on a page holding `pageCards`: its own stack's on a
// stacking binder, else the first empty one.
export function pocketFor(card, pageCards, allowStacking = false) {
  if (allowStacking) {
    const twin = pageCards.find(c => c.entry_id !== card.entry_id && pocketOf(c) > 0 && stackOf(c) === stackOf(card));
    if (twin) return pocketOf(twin);
  }
  const used = new Set(pageCards.map(pocketOf));
  let pocket = 1;
  while (used.has(pocket)) pocket += 1;
  return pocket;
}

// File a card where the walkthrough showed it. PUT /collection/:id picks the
// pocket itself (the first empty one), so after a skipped card it would not be
// the one on screen; /place puts it in the pocket named. A pocket or page filled
// since the walkthrough was made falls back to the server's choice.
export async function fileAsShown(entryId, rec, location, { send = sendJson } = {}) {
  const fallback = () => send(`/api/collection/${entryId}`, 'PUT',
    { location_id: rec.location_id, compartment_id: rec.compartment_id, position: rec.position });
  if (!keepsPockets(location)) return (await fallback()).data || {};
  try {
    const { data } = await send(`/api/collection/${entryId}/place`, 'POST',
      { compartment_id: rec.compartment_id, slot: Math.floor(rec.position / 1000) });
    return data || {};
  } catch (err) {
    const taken = err instanceof ApiError && (err.status === 409 || err.body?.code === 'compartment_full');
    if (!taken) throw err;
    return (await fallback()).data || {};
  }
}
