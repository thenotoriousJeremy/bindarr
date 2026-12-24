import { TrendingDown, TrendingUp } from 'lucide-react';
import { changeSince, shortDay } from '../../utils/valueTimeline';
import { priceText } from '../../utils/formatPrice';
import { fillParts } from '../../utils/translate';
import { useT } from '../../utils/i18n';

// "+$186.40 in 30 days": how far prices moved the line on the chart, which is not what
// cards bought meanwhile added to it. Where Bindarr has recorded prices for less than the
// period, it says since when. `timeline` is readTimeline's.
export default function Moved({ timeline, period, currency }) {
  const { t, locale } = useT();
  const change = timeline?.change;
  if (!change) return null;
  if (timeline.recordedSince === null) return t('dash.pricesFromNow');
  const since = changeSince(timeline);
  const when = since ? t('dash.changeSince', { date: shortDay(since, locale) }) : t(`home.in.${period}`);
  if (Math.abs(change.price) < 0.01) return t('home.same', { when });
  const up = change.price > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return fillParts(t('home.change', { when }), {
    amount: <b key="amount" className={up ? 'home-up' : 'home-down'}><Icon size={15} aria-hidden="true" /> {up ? '+' : '−'}{priceText(Math.abs(change.price), currency)}</b>,
  });
}
