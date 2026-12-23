import { Suspense } from 'react';
import ChartFallback from '../charts/ChartFallback';
import { currencySymbol } from '../../utils/formatPrice';
import { shortDay } from '../../utils/valueTimeline';
import { lazyNamed } from '../../utils/lazyWithReload';
import { useT } from '../../utils/i18n';

// Loaded after the numbers and lists, which do not wait for it.
const ValueTimeline = lazyNamed(() => import('../charts/DashboardCharts'), 'ValueTimeline');

// What the cards were worth over the period. A point has no value where the collection
// cannot be given one total.
export default function ValueChart({ timeline, query, currency }) {
  const { t, locale } = useT();
  const points = (timeline?.points || []).filter(p => p.value != null);
  const waiting = query.loading && !query.data;
  if (!waiting && points.length < 2) return <p className="glass-panel home-ask home-note">{query.error ? t('dash.errStats') : t('fx.noRatesTotal')}</p>;
  return (
    <div className="glass-panel home-chart">
      {waiting ? <div key="wait" className="spinner" /> : (
        <Suspense fallback={<ChartFallback />}>
          <ValueTimeline data={points.map((p, i) => ({ ...p, date: i === points.length - 1 ? t('home.today') : p.label ?? shortDay(p.at, locale) }))} symbol={currency ? currencySymbol(currency) : ''} />
        </Suspense>
      )}
    </div>
  );
}
