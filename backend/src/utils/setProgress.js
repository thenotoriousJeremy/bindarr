// How far along the sets are that somebody has cards of: for Home and the Sets page.
const db = require('../db');
const setListing = require('../setListing');
const languages = require('./languages');
const { normId, unpadId, normName } = require('./setCatalogueMatch');
const { ownedByNumber } = require('./setCompletion');

// Set progress for the dashboard, counted by the set page's rules
// (utils/setCompletion.js) so a set reads the same on both: a card of the set is
// owned when any copy has its collector number, in any language ("#7" and "#007"
// are one card) unless listed cards share that number, and a Pokémon set also
// gathers copies filed under the other provider's id for it. `rows` are the copies
// the user owns (no wishlist), with card_id, name, game, set_id, set_name, number,
// language and quantity.
//
// The size is the set's listing when the set page has listed it, the number that
// page counts against; else the `sets` table's printed_total (what a player counts
// to), else its total. A set with neither has no completion to report and is
// skipped: "3 / 150" for a set of 64 cards is a wrong answer presented as a
// measurement, which a flat-150 fallback once was. Magic's card_cache codes are
// bare ("mh3") and its `sets` ids prefixed ("mtg-mh3"), so the id is mapped.
async function setCompletionProgress(rows) {
  const groups = new Map();
  const buckets = new Map();
  const bucket = (game, kind, key, row) => {
    if (!key) return;
    const k = `${game}|${kind}|${key}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(row);
  };
  for (const row of rows) {
    if (!row.set_id) continue;
    const game = row.game || 'pokemon';
    const key = `${game}|${row.set_id}`;
    if (!groups.has(key)) groups.set(key, { game, setId: row.set_id, name: row.set_name, rows: [] });
    groups.get(key).rows.push(row);
    bucket(game, 'id', normId(row.set_id), row);
    bucket(game, 'unpad', unpadId(row.set_id), row);
    if (game === 'pokemon') bucket(game, 'name', normName(row.set_name), row);
  }
  if (!groups.size) return [];

  const setRowId = (g) => (g.game === 'mtg' ? `mtg-${String(g.setId).toLowerCase()}` : g.setId);
  const sizes = new Map();
  const ids = [...new Set([...groups.values()].map(setRowId))];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const s of await db.all(
      `SELECT id, COALESCE(NULLIF(printed_total, 0), NULLIF(total, 0)) AS size FROM sets WHERE id IN (${part.map(() => '?').join(',')})`, part
    )) sizes.set(s.id, s.size);
  }

  // The listing key the set page would read: the language most of the copies are
  // in, for Pokémon, whose sets differ by language.
  const listingKeys = new Map();
  for (const [key, g] of groups) {
    let lang = 'en';
    if (g.game === 'pokemon') {
      const counts = new Map();
      for (const r of g.rows) counts.set(r.language, (counts.get(r.language) || 0) + 1);
      lang = languages.toCode([...counts].sort((a, b) => b[1] - a[1])[0][0] || 'English');
    }
    if (setListing.supports(g.game)) listingKeys.set(key, { game: g.game, ...setListing.listingKey(g.game, g.setId, lang) });
  }
  const listed = new Map();
  const wanted = [...new Set([...listingKeys.values()].map(k => k.setId))];
  for (let i = 0; i < wanted.length; i += 500) {
    const part = wanted.slice(i, i + 500);
    for (const l of await db.all(
      `SELECT game, language, set_id, card_ids FROM set_listings WHERE set_id IN (${part.map(() => '?').join(',')})`, part
    )) {
      let cardIds = [];
      try { cardIds = JSON.parse(l.card_ids) || []; } catch { cardIds = []; }
      listed.set(`${l.game}|${l.language}|${l.set_id}`, cardIds);
    }
  }
  const listedIds = (key) => {
    const lk = listingKeys.get(key);
    return (lk && listed.get(`${lk.game}|${lk.lang}|${lk.setId}`)) || [];
  };

  // The listed cards' numbers and names, to tell shared numbers apart. All sets in
  // one pass. A TCGplayer set nobody has opened has no listing yet; its listing
  // would be its cached rows (setListing.listedFromCache), so those are read instead.
  const cardsById = new Map();
  const shownIds = [...new Set([...groups.keys()].flatMap(listedIds))];
  for (let i = 0; i < shownIds.length; i += 500) {
    const part = shownIds.slice(i, i + 500);
    for (const c of await db.all(
      `SELECT id, name, number FROM card_cache WHERE id IN (${part.map(() => '?').join(',')})`, part
    )) cardsById.set(c.id, c);
  }
  const unlisted = new Map();
  const cachedSets = [...groups].filter(([key, g]) => setListing.listedFromCache(g.game, g.setId) && !listedIds(key).length).map(([, g]) => g.setId);
  for (let i = 0; i < cachedSets.length; i += 500) {
    const part = cachedSets.slice(i, i + 500);
    for (const c of await db.all(
      `SELECT id, name, number, set_id FROM card_cache WHERE set_id IN (${part.map(() => '?').join(',')})`, part
    )) {
      if (!unlisted.has(c.set_id)) unlisted.set(c.set_id, []);
      unlisted.get(c.set_id).push(c);
    }
  }

  const progress = [];
  for (const [key, g] of groups) {
    const cardIds = listedIds(key);
    const total = cardIds.length || sizes.get(setRowId(g));
    if (!total) continue;
    const set = { id: g.setId, name: g.name };
    const candidates = new Set([
      ...(buckets.get(`${g.game}|id|${normId(set.id)}`) || []),
      ...(buckets.get(`${g.game}|unpad|${unpadId(set.id)}`) || []),
      ...(g.game === 'pokemon' ? (buckets.get(`${g.game}|name|${normName(set.name)}`) || []) : []),
    ]);
    const cards = cardIds.length ? cardIds.map(id => cardsById.get(id)).filter(Boolean) : unlisted.get(g.setId);
    const owned = [...ownedByNumber([...candidates], set, g.game, cards).values()].filter(e => e.quantity > 0).length;
    progress.push({
      game: g.game,
      lang: listingKeys.get(key)?.lang || 'en',
      setId: g.setId,
      setName: g.name || 'Other',
      ownedUnique: owned,
      totalCards: total,
      // Rounded as the set page rounds it.
      percent: Math.min(100, Math.round((owned / total) * 1000) / 10),
    });
  }
  return progress;
}

module.exports = { setCompletionProgress };
