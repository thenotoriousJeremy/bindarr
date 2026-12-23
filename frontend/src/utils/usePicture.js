import { useEffect, useState } from 'react';
import { fetchJson } from './request';

// Profile pictures by their id (GET /api/friends/pictures/:id). An id only ever means one
// picture, so each is asked for once, however many posts it is next to. Not the address of an
// <img>: that would go without the session's token, and nowhere at all in the phone app.
const kept = new Map();
const asked = new Map();

function load(id) {
  if (!asked.has(id)) {
    asked.set(id, fetchJson(`/api/friends/pictures/${id}`)
      .then(({ data }) => { if (data?.image) kept.set(id, data.image); })
      .catch(() => { /* the initial stays; the next one to show it asks again */ })
      .finally(() => asked.delete(id)));
  }
  return asked.get(id);
}

// The picture, or null while there is none.
export function usePicture(id) {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!id || kept.has(id)) return undefined;
    let on = true;
    load(id).then(() => { if (on) redraw(n => n + 1); });
    return () => { on = false; };
  }, [id]);
  return (id && kept.get(id)) || null;
}
