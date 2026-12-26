import { fetchJson } from './request.js';
import { waiting } from './waiting.js';

// Loads a collection list through GET /collection's paging: one small page to
// paint the first screen, then the rest in large pages fetched together and
// committed once. A first page that is the whole list (most collections) is
// the only request.
export const FIRST_PAGE = 120;
export const REST_PAGE = 5000;

// Offsets of the pages after the first.
export function restOffsets(total, firstSize, pageSize = REST_PAGE) {
  const offsets = [];
  for (let offset = firstSize; offset < total; offset += pageSize) offsets.push(offset);
  return offsets;
}

// Joins pages in order and drops a row already seen. Offsets are positions in a
// list that can change between two requests: a card added meanwhile pushes
// every later row down one, and the row on a page boundary would otherwise come
// back twice. (A row deleted meanwhile can be missed instead; the refetch that
// the deletion itself triggers puts that right.)
export function mergePages(pages, idOf = (row) => row.entry_id) {
  const seen = new Set();
  const out = [];
  for (const page of pages) {
    for (const row of page) {
      const id = idOf(row);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row);
    }
  }
  return out;
}

// `baseUrl` is the /api/collection URL with its filters, without limit/offset.
// `push(rows)` (optional) receives the first page early. Changes still waiting to be
// sent are put on the whole list, not on its pages, whose sizes are counted here.
export async function loadCollectionPages(baseUrl, { signal, push, fetchImpl, firstSize = FIRST_PAGE, pageSize = REST_PAGE } = {}) {
  const sep = baseUrl.includes('?') ? '&' : '?';
  const page = (limit, offset) => fetchJson(`${baseUrl}${sep}limit=${limit}&offset=${offset}`, { signal, fetchImpl });
  const { data: first, res } = await page(firstSize, 0);
  const total = Number(res.headers.get('X-Total-Count'));
  if (!Number.isFinite(total) || first.length >= total || first.length < firstSize) return waiting.overAll(baseUrl, first);
  if (push) push(waiting.overAll(baseUrl, first));
  const rest = await Promise.all(restOffsets(total, firstSize, pageSize).map(offset => page(pageSize, offset).then(r => r.data)));
  return waiting.overAll(baseUrl, mergePages([first, ...rest]));
}

// The game on screen first, so its cards show without waiting for every other
// game's, then the whole list as before: it is what the page keeps, what a change
// of game shows at once and what is there without a connection. With no game to
// put first, or with cards on screen already (no `push`), only the whole list.
export async function loadGameFirst(baseUrl, game, { push, ...options } = {}) {
  if (!push || !game) return loadCollectionPages(baseUrl, { push, ...options });
  try {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const mine = await loadCollectionPages(`${baseUrl}${sep}game=${encodeURIComponent(game)}`, { push, ...options });
    if (mine.length) push(mine);
  } catch (error) {
    // Without a connection this game's own list may never have been kept.
    if (options.signal?.aborted) throw error;
    return loadCollectionPages(baseUrl, { push, ...options });
  }
  return loadCollectionPages(baseUrl, options);
}
