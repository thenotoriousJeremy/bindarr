import ChartFrame from './ChartFrame';
import { fitText, linear, niceTicks, textWidth } from './chartMath';

// A bar with its far end rounded, square where it stands on the baseline.
function barPath(x, y, width, height, horizontal) {
  if (width <= 0 || height <= 0) return '';
  const r = Math.min(4, horizontal ? height / 2 : width / 2, horizontal ? width : height);
  return horizontal
    ? `M ${x} ${y} h ${width - r} q ${r} 0 ${r} ${r} v ${height - 2 * r} q 0 ${r} ${-r} ${r} h ${r - width} Z`
    : `M ${x} ${y + height} v ${r - height} q 0 ${-r} ${r} ${-r} h ${width - 2 * r} q ${r} 0 ${r} ${r} v ${height - r} Z`;
}

// Bars from zero, one series. items: [{ name, label, value, color }] where
// `label` is what fits on the axis and `name` is the whole of it. `horizontal`
// lays them as rows, for long names. `whole` for counts.
export default function BarChart({ items, label, format = String, color, horizontal = false, whole = false }) {
  const max = Math.max(0, ...items.map(d => d.value));
  const summary = `${label}: ${items.map(d => `${d.name}: ${format(d.value)}`).join(', ')}.`;

  const layout = ({ width, height }) => {
    if (horizontal) {
      const names = Math.min(Math.ceil(Math.max(0, ...items.map(d => textWidth(d.label)))) + 8, Math.floor(width * 0.4));
      // As many round numbers as have room for the longest.
      let count = 6;
      let ticks = niceTicks(0, max, count, { whole });
      while (count > 2 && ticks.length * (textWidth(format(ticks[ticks.length - 1])) + 12) > width - names) {
        ticks = niceTicks(0, max, --count, { whole });
      }
      const right = Math.ceil(textWidth(format(ticks[ticks.length - 1])) / 2) + 2;
      const band = (height - 22) / (items.length || 1);
      return { ticks, start: names, band, scale: linear(0, ticks[ticks.length - 1], names, width - right) };
    }
    const ticks = niceTicks(0, max, 5, { whole });
    const left = Math.ceil(Math.max(...ticks.map(v => textWidth(format(v))))) + 8;
    const band = (width - left) / (items.length || 1);
    return { ticks, start: left, band, scale: linear(0, ticks[ticks.length - 1], height - 22, 8) };
  };

  const pick = (x, y, size) => {
    const { start, band } = layout(size);
    const i = Math.floor((horizontal ? y : x - start) / band);
    return i >= 0 && i < items.length ? i : null;
  };

  const anchor = (i, size) => {
    const { band, start, scale } = layout(size);
    return horizontal
      ? { x: scale(items[i].value), y: band * (i + 0.5) + 24 }
      : { x: start + band * (i + 0.5), y: scale(items[i].value) };
  };

  return (
    <ChartFrame count={items.length} summary={summary} read={(i) => ({ title: items[i].name, value: format(items[i].value) })} pick={pick} anchor={anchor}>
      {(size, active) => {
        const { ticks, start, band, scale } = layout(size);
        const thick = Math.max(1, Math.min(horizontal ? 20 : 32, band - 4));
        return (
          <>
            {ticks.map(v => (horizontal ? (
              <g key={v}>
                <line className="chart-grid" x1={scale(v)} x2={scale(v)} y1={0} y2={size.height - 22} />
                <text x={scale(v)} y={size.height - 6} textAnchor="middle">{format(v)}</text>
              </g>
            ) : (
              <g key={v}>
                <line className="chart-grid" x1={start} x2={size.width} y1={scale(v)} y2={scale(v)} />
                <text x={start - 6} y={scale(v)} textAnchor="end" dominantBaseline="middle">{format(v)}</text>
              </g>
            )))}
            {items.map((d, i) => {
              const centre = (horizontal ? 0 : start) + band * (i + 0.5);
              return (
                <g key={i} opacity={active == null || active === i ? 1 : 0.55}>
                  <path
                    d={horizontal
                      ? barPath(start, centre - thick / 2, scale(d.value) - start, thick, true)
                      : barPath(centre - thick / 2, scale(d.value), thick, scale(0) - scale(d.value), false)}
                    style={{ fill: d.color || color }}
                  />
                  {horizontal
                    ? <text x={start - 8} y={centre} textAnchor="end" dominantBaseline="middle">{fitText(d.label, start - 8)}</text>
                    : <text x={centre} y={size.height - 6} textAnchor="middle">{fitText(d.label, band - 2)}</text>}
                </g>
              );
            })}
          </>
        );
      }}
    </ChartFrame>
  );
}
