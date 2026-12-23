import ChartFrame from './ChartFrame';
import { polar, ringPath, sliceAt, slices } from './chartMath';

// Shares of a whole as a ring. items: [{ name, value, color }]. The radii shrink
// to the box when it is small. `legend` names the slices under it.
export default function Donut({ items, label, format = String, innerRadius = 50, outerRadius = 70, legend = false }) {
  const angles = slices(items.map(d => d.value));
  const summary = `${label}: ${items.map(d => `${d.name}: ${format(d.value)}`).join(', ')}.`;

  const layout = ({ width, height }) => {
    const outer = Math.max(8, Math.min(outerRadius, Math.min(width, height) / 2 - 2));
    return { cx: width / 2, cy: height / 2, outer, inner: outer * (innerRadius / outerRadius) };
  };

  const ring = (
    <ChartFrame
      count={items.length}
      summary={summary}
      read={(i) => ({ title: items[i].name, value: format(items[i].value) })}
      pick={(x, y, size) => { const l = layout(size); return sliceAt(angles, x, y, l.cx, l.cy, l.inner, l.outer); }}
      anchor={(i, size) => {
        const { cx, cy, inner, outer } = layout(size);
        const [x, y] = polar(cx, cy, (inner + outer) / 2, (angles[i].start + angles[i].end) / 2);
        return { x, y };
      }}
    >
      {(size, active) => {
        const { cx, cy, inner, outer } = layout(size);
        return items.map((d, i) => angles[i].end > angles[i].start && (
          <path
            key={i}
            d={ringPath(cx, cy, inner, outer, angles[i].start, angles[i].end)}
            // A gap of the card's own colour keeps neighbouring slices apart.
            style={{ fill: d.color, stroke: items.length > 1 ? 'var(--bg-secondary)' : 'none' }}
            strokeWidth="2"
            opacity={active == null || active === i ? 1 : 0.55}
          />
        ));
      }}
    </ChartFrame>
  );

  if (!legend) return ring;
  return (
    <div className="chart-with-legend">
      {ring}
      <ul className="chart-legend">
        {items.map((d, i) => (
          <li key={i}><span className="chart-swatch" style={{ background: d.color }} aria-hidden="true" />{d.name}</li>
        ))}
      </ul>
    </div>
  );
}
