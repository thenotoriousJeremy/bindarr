import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import CardImage from './CardImage';
import Price from './Price';
import { useT } from '../utils/i18n';
import { onActivateKey } from '../utils/a11y';
import { showsWorth } from '../utils/games';
import { langCode } from '../utils/languages';
import { LatestRequest, isAbortError } from '../utils/request';

// "Change printing": every other printing of a card, to move copies onto the one
// they really are (a scan or an import that found the right card in the wrong
// set). The same all-printings search the scanner's picker runs, kept to the
// card's own name, since the server only moves a copy to another printing of the
// same card. `card` needs name, game, language and card_id; `onPick(printing)`.
const PAGE = 60;

export default function PrintingPicker({ card, onPick, onCancel, showToast }) {
  const { t } = useT();
  const [printings, setPrintings] = useState(null);
  const [total, setTotal] = useState(null);
  const [shown, setShown] = useState(PAGE);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    const latest = new LatestRequest();
    const req = latest.begin();
    const names = (c) => [c.name, c.printed_name].filter(Boolean).map(n => String(n).trim().toLowerCase());
    const sameName = (a, b) => names(a).some(n => names(b).includes(n));
    (async () => {
      try {
        const p = new URLSearchParams({
          game: card.game || 'pokemon',
          lang: langCode(card.language || 'English'),
          name: card.name,
          prints: '1',
          scope: 'internet',
        });
        const res = await fetch(`/api/search?${p.toString()}`, { signal: req.signal });
        const all = res.ok ? await res.json() : [];
        if (!req.isLatest()) return;
        const found = (Array.isArray(all) ? all : []).filter(c => c.id !== card.card_id && sameName(c, card));
        const count = parseInt(res.headers.get('X-Total-Count'), 10);
        setTotal(Number.isFinite(count) && count > all.length ? count : null);
        setPrintings(found);
        if (found.length === 0 && showToast) showToast(t('scan.noOtherPrintings'));
      } catch (err) {
        if (isAbortError(err)) return;
        setPrintings([]);
        if (showToast) showToast(t('scan.noOtherPrintings'));
      }
    })();
    return () => latest.cancel();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one search per card
  }, [card.card_id, card.name, card.game, card.language]);

  if (printings === null) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        <RefreshCw size={14} className="spin" /> {t('finder.gettingPrintings')}
      </div>
    );
  }

  const query = filter.trim().toLowerCase();
  const visible = printings.filter(p => !query || [p.set_name, p.set_id, p.number].some(v => String(v || '').toLowerCase().includes(query)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
        {total
          ? t('inspector.printingsCapped', { n: printings.length, total, name: card.name })
          : t('scan.allPrintings', { n: printings.length, name: card.name })}
      </div>
      {printings.length > PAGE && (
        <input type="search" className="input-control" value={filter}
          onChange={(e) => { setFilter(e.target.value); setShown(PAGE); }}
          placeholder={t('inspector.filterPrintings')} aria-label={t('inspector.filterPrintings')}
          style={{ fontSize: '0.75rem', padding: '0.35rem 0.5rem' }} />
      )}
      {visible.length === 0 && <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{t('scan.noSetMatches')}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: '0.6rem', maxHeight: '280px', overflowY: 'auto', padding: '0.25rem' }}>
        {visible.slice(0, shown).map(p => (
          <div key={p.id} className="tcg-card" role="button" tabIndex={0} onClick={() => onPick(p)} onKeyDown={onActivateKey(() => onPick(p))} style={{ cursor: 'pointer' }}>
            <div className="tcg-card-inner" style={{ border: '1px solid var(--border-glass-hover)' }}>
              <CardImage card={p} className="tcg-card-image" loading="lazy" decoding="async" />
            </div>
            <div className="tcg-card-info" style={{ textAlign: 'center', marginTop: '0.35rem' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)' }}>#{p.number}</div>
              <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)' }}>{p.set_name}</div>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--accent-yellow)' }}>{showsWorth(p.game, p.price_trend) && <Price value={p.price_trend} currency={p.price_currency} />}</div>
            </div>
          </div>
        ))}
      </div>
      {visible.length > shown && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShown(n => n + PAGE)}>
          {t('scan.seeMoreMatches', { n: Math.min(PAGE, visible.length - shown) })}
        </button>
      )}
      {onCancel && <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{t('common.cancel')}</button>}
    </div>
  );
}
