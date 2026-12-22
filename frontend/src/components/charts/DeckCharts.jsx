import BarChart from './BarChart';
import Donut from './Donut';
import { useT } from '../../utils/i18n';

// The deck analytics plots, in their own module so they are fetched when a
// deck's stats are first drawn instead of with the deck list. Each one fills the
// sized box its caller wraps it in.

export function CostCurveBars({ data }) {
  const { t } = useT();
  return (
    <BarChart
      items={data.map(d => ({ name: d.cost, label: d.cost, value: d.count }))}
      label={t('deck.costCurve')}
      color="var(--accent-blue)"
      whole
    />
  );
}

// `colors` is shared with the legend the caller draws beside it.
export function SupertypeDonut({ data, colors }) {
  const { t } = useT();
  return (
    <Donut
      items={data.map((d, i) => ({ name: d.name, value: d.value, color: colors[i % colors.length] }))}
      label={t('deck.supertypeBreakdown')}
      innerRadius={50}
      outerRadius={70}
    />
  );
}

// Each datum brings its own `color` (deck/DeckStats, from utils/cardColors), so
// its label can be translated without losing it.
export function TypeBars({ data }) {
  const { t } = useT();
  return (
    <BarChart
      items={data.map(d => ({ name: d.name, label: d.name, value: d.value, color: d.color }))}
      label={t('dash.cards')}
      color="var(--accent-yellow)"
      whole
    />
  );
}
