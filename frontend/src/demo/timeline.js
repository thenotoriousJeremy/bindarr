// The demo's answer to /api/stats/history?detail=1, made from its captured bare
// history: one point a day up to today, scaled so the last is the captured Net
// Worth, with the change worked out as the server does.
export function demoTimeline(captured, netWorth, now = Date.now()) {
  const last = captured[captured.length - 1].value;
  const cents = (n) => Math.round(n * 100) / 100;
  const points = captured.map((p, i) => ({
    at: new Date(now - (captured.length - 1 - i) * 86400000).toISOString(),
    value: cents(p.value * (netWorth / last)),
  }));
  const first = points[0].value;
  const price = cents(netWorth - first);
  return {
    points,
    change: { price, percent: first > 0 ? Math.round((price / first) * 1000) / 10 : null, added: 0, addedCopies: 0 },
    recordedSince: points[0].at,
  };
}
