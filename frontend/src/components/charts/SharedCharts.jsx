import BarChart from './BarChart';
import Donut from './Donut';
import { useT } from '../../utils/i18n';
import { useFx } from '../../utils/useFx';

// The shared-collection page's plots, in their own module so a visitor sees the
// owner's numbers and cards first. Each one fills the sized .chart-container its
// caller wraps it in.

// A Magic set is labelled by its set code (MH3, LTR), which fits where its full
// name does not; the name shows on hover. Other games keep the set name.
const setAxisLabel = (set) => (set.game === 'mtg' && set.id ? String(set.id).toUpperCase() : set.name);

export function SharedSetBars({ data, currency }) {
  const { t } = useT();
  const { show } = useFx();
  return (
    <BarChart
      items={data.map(set => ({ name: set.name, label: setAxisLabel(set), value: set.value }))}
      label={t('dash.value')}
      color="var(--accent-blue)"
      format={(v) => show(v, currency).text}
      horizontal
    />
  );
}

export function SharedDonut({ data, colorKey }) {
  const { t } = useT();
  return (
    <Donut
      items={data.map(d => ({ name: d.name, value: d.value, color: d[colorKey] }))}
      label={t('nav.cards')}
      innerRadius={50}
      outerRadius={80}
      legend
    />
  );
}
