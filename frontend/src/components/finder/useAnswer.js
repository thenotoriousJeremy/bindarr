import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJson } from '../../utils/request';
import { loadCollectionPages } from '../../utils/collectionPages';
import { waiting } from '../../utils/waiting';
import { askAgain } from '../../utils/finder';
import { openOffline } from '../../utils/finderOffline';

const NOTHING = { key: null, stamp: 0, answer: null, error: null };

// One question to the search, put again while the server is still finding out more.
// `key` names it (null: none), and `ask(deep, signal)` puts it: a new one after `wait`
// ms, the same one again at once when `stamp` changes. The last answer stays until the
// next is in: `settled` says whether it is this question's, `answered` the stamp it
// was put with.
export function useAnswer(key, ask, { stamp = 0, wait = 0 } = {}) {
  const [state, setState] = useState(NOTHING);
  const latest = useRef(null);
  latest.current = { ask, wait };
  const last = useRef(null);
  useEffect(() => {
    const again = last.current === key;
    last.current = key;
    if (key === null) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const began = Date.now();
    const asked = {};
    let timer = null;
    const put = async (deep) => {
      try {
        const answer = await latest.current.ask(deep, signal);
        if (signal.aborted) return;
        setState({ key, stamp, answer, error: null });
        const next = askAgain(answer, Date.now() - began, asked);
        if (next) timer = setTimeout(put, next.wait, next.deep);
      } catch (error) {
        if (signal.aborted) return;
        console.warn('Search failed:', error.message);
        setState(prev => ({ key, stamp, answer: prev.key === key ? prev.answer : null, error }));
      }
    };
    timer = setTimeout(put, again ? 0 : latest.current.wait, false);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, stamp]);
  return { answer: state.answer, error: state.error, answered: state.stamp, settled: key !== null && state.key === key };
}

export const askServer = async (url, signal) => (await fetchJson(url, { signal })).data;

// The user's own cards while the server cannot be reached: the pages of the collection
// CopyList loads, which the service worker keeps. Read once, opened once per game,
// and all again after a change made meanwhile (utils/waiting.js) or a time offline.
const COLLECTION = '/api/collection?list_type=collection&fields=grid';
export function useOwnCards(offline) {
  const kept = useRef(null);
  useEffect(() => { if (!offline) kept.current = null; }, [offline]);
  return useCallback(async (game) => {
    if (!kept.current || kept.current.version !== waiting.getVersion()) {
      const named = (url) => fetchJson(url).then(r => r.data, () => null);
      const read = Promise.all([loadCollectionPages(COLLECTION), named('/api/locations'), named('/api/tags')]);
      kept.current = { read, games: new Map(), version: waiting.getVersion() };
      read.catch(() => { kept.current = null; });
    }
    const { read, games } = kept.current;
    const [rows, locations, tags] = await read;
    if (!games.has(game)) games.set(game, openOffline(rows, { game, locations: locations || [], tags: tags?.tags || [] }));
    return games.get(game);
  }, []);
}
