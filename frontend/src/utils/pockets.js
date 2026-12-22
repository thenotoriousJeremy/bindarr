// A binder that keeps each card in its pocket (sort_order 'custom'), from the
// client's side: filing a card in the pocket it was shown.
import { isBinderType } from './cardOptions.js';
import { ApiError, sendJson } from './request.js';

export const keepsPockets = (location) => !!location && isBinderType(location.type) && location.sort_order === 'custom';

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
