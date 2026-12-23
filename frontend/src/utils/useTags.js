import { useCallback, useMemo } from 'react';
import { useApi } from './useApi';

// The signed-in user's tags (GET /api/tags): their own labels for copies, with how
// many copies carry each. `byId` finds one; `create` adds one and refreshes the
// list, resolving the new tag (or null and the server's error body).
export function useTags({ deps = [] } = {}) {
  const { data, refetch, error } = useApi('/api/tags', null, { deps });
  const tags = useMemo(() => (Array.isArray(data?.tags) ? data.tags : []), [data]);
  const byId = useMemo(() => new Map(tags.map(tag => [tag.id, tag])), [tags]);

  const create = useCallback(async (name, color) => {
    try {
      const res = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, ...(color ? { color } : {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { tag: null, error: body };
      await refetch();
      return { tag: body.tag, error: null };
    } catch (err) {
      return { tag: null, error: { error: String(err && err.message) } };
    }
  }, [refetch]);

  return { tags, byId, loaded: !!data, create, reload: refetch, error };
}

// A tag's chip colours: its own colour as the background, and dark or light text
// by the colour's brightness, so a yellow tag stays readable.
export function tagChipStyle(color) {
  const hex = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : '#3B82F6';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const light = (r * 299 + g * 587 + b * 114) / 1000 > 150;
  return { background: hex, color: light ? '#111827' : '#ffffff' };
}

// Eight colours a new tag can take, picked in turn so neighbouring tags differ.
export const TAG_COLORS = ['#3B82F6', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#14B8A6', '#EC4899', '#64748B'];
