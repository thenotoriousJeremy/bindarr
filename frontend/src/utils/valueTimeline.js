// What Home reads from GET /api/stats/history?detail=1.

// { points: [{ at, value, label? }], change, recordedSince }. A server from
// before ?detail answers with a bare array of { date, value } (the phone app can
// be newer than its server): its points are drawn under its own labels, and
// there is no change to show.
export function readTimeline(data) {
  if (Array.isArray(data)) {
    return { points: data.map((p, i) => ({ at: i, value: p.value, label: p.date })), change: null, recordedSince: undefined };
  }
  if (data && Array.isArray(data.points)) return data;
  return null;
}

// The date recording began, when that is later than the chart's first point and
// so worth saying; else null.
export function changeSince(timeline) {
  const first = timeline?.points?.[0];
  if (!first || !timeline.recordedSince) return null;
  return Date.parse(timeline.recordedSince) > Date.parse(first.at) ? timeline.recordedSince : null;
}

// A day, in the reader's language; with the year only when it is not this one.
export function shortDay(at, locale, now = new Date()) {
  const date = new Date(at);
  const year = date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' };
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...year });
}

// One card's prices. 30 days are Cardmarket's averages and what Bindarr has seen; "all" is
// what it has seen since it was installed. No source sells more than that.
export const historyUrl = (cardId, range = '30d') => `/api/cards/${encodeURIComponent(cardId)}/price-history?range=${range}`;
