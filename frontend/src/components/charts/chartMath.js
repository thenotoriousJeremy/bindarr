// The arithmetic behind the charts, apart from the drawing so it can be tested.

// Round numbers to mark an axis with, covering min..max: steps of 1, 2, 2.5 or 5
// times a power of ten, about `count` of them. `whole` keeps the step at 1 or
// more, for counts.
export function niceTicks(min, max, count = 5, { whole = false } = {}) {
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (lo === hi) {
    // A flat line gets room above and below, so it isn't drawn on an edge.
    const pad = Math.abs(lo) * 0.05 || 1;
    lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
    hi += pad;
  }
  const raw = (hi - lo) / Math.max(count - 1, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw * 0.999);
  if (whole) step = Math.max(1, Math.ceil(step));
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

// Value -> pixel, from [d0, d1] to [r0, r1].
export const linear = (d0, d1, r0, r1) => (v) => (d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));

// The index of the number in `xs` (ascending) closest to x.
export function nearestIndex(xs, x) {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
  return best;
}

// Which of `count` points to label under an axis of `width` pixels, each label
// `room` pixels wide: evenly spread, the last always among them.
export function labelIndexes(count, width, room) {
  if (count <= 0) return [];
  const fit = Math.max(1, Math.floor(width / room));
  const every = Math.max(1, Math.ceil(count / fit));
  const out = [];
  for (let i = count - 1; i >= 0; i -= every) out.unshift(i);
  return out;
}

// About how wide text is at `size` pixels: enough to make room for it.
export const textWidth = (text, size = 12) => String(text).length * size * 0.6;

// `text`, cut with an ellipsis to fit `width` pixels.
export function fitText(text, width, size = 12) {
  const s = String(text ?? '');
  if (textWidth(s, size) <= width) return s;
  const keep = Math.max(1, Math.floor(width / (size * 0.6)) - 1);
  return `${s.slice(0, keep).trimEnd()}…`;
}

// A donut's slices as angles in radians, clockwise from 12 o'clock.
export function slices(values) {
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  let at = 0;
  return values.map(v => {
    const start = at;
    at += total ? (Math.max(0, v) / total) * Math.PI * 2 : 0;
    return { start, end: at };
  });
}

const polar = (cx, cy, r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];

// The outline of one slice of a ring. A full circle is drawn as two halves: an
// arc that ends where it starts draws nothing.
export function ringPath(cx, cy, inner, outer, start, end) {
  if (end - start >= Math.PI * 2 - 1e-6) {
    const mid = start + Math.PI;
    return `${ringPath(cx, cy, inner, outer, start, mid)} ${ringPath(cx, cy, inner, outer, mid, start + Math.PI * 2)}`;
  }
  const large = end - start > Math.PI ? 1 : 0;
  const p = (r, a) => polar(cx, cy, r, a).map(n => n.toFixed(2)).join(' ');
  return `M ${p(outer, start)} A ${outer} ${outer} 0 ${large} 1 ${p(outer, end)} L ${p(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${p(inner, start)} Z`;
}

// The slice under a point, or null outside the ring (with `slack` pixels of
// forgiveness for a finger).
export function sliceAt(angles, x, y, cx, cy, inner, outer, slack = 12) {
  const r = Math.hypot(x - cx, y - cy);
  if (r < inner - slack || r > outer + slack) return null;
  const a = (Math.atan2(x - cx, cy - y) + Math.PI * 2) % (Math.PI * 2);
  const i = angles.findIndex(s => a >= s.start && a < s.end);
  return i < 0 ? null : i;
}

export { polar };

// Where an arrow, Home or End key takes the reader among `count` points; null
// for any other key. With nothing chosen yet, the first arrow starts at an end.
export function keyStep(key, active, count) {
  if (!count) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (!step) return null;
  if (active == null) return step > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, active + step));
}
