import { useState, useEffect, useMemo } from 'react';
import { ShieldAlert } from 'lucide-react';
import Logo from './Logo';
import RiotNotice from './RiotNotice';
import { isBinderType } from '../utils/cardOptions';
import ContainerPages from './ContainerPages';
import { artPocketsByPage } from '../utils/binderArtGeometry';
import { useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';

// A single shared container, read-only (ContainerPages): a binder gets its pocket
// spread, a box its coverflow.
function SharedContainer({ shareToken, containerId }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    if (urlTheme) document.documentElement.setAttribute('data-theme', urlTheme);
  }, []);

  useEffect(() => {
    const fetchContainer = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await fetch(`/api/shared/${shareToken}/containers/${containerId}`);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(apiErrorText(t, errData, 'shared.errLoadContainer'));
        }
        setData(await res.json());
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchContainer();
  }, [shareToken, containerId, t]);

  // The owner's binder artwork. These image URLs are public share routes, so
  // they go straight into <img src>.
  const artByPage = useMemo(() => {
    if (!data || !isBinderType(data.location?.type)) return new Map();
    const byPage = artPocketsByPage({ layers: data.artwork || [], compartments: data.compartments || [], pageColumns: data.location.page_columns });
    for (const pockets of byPage.values()) {
      for (const [slot, piece] of pockets) pockets.set(slot, { ...piece, src: piece.imageUrl });
    }
    return byPage;
  }, [data]);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '80vh' }}>
        <div className="spinner"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', padding: '1rem' }}>
        <div className="glass-panel" style={{ textAlign: 'center', maxWidth: '400px', width: '100%', padding: '2.5rem 1.5rem', border: '1px solid rgba(255, 71, 71, 0.2)' }}>
          <ShieldAlert size={48} style={{ color: 'var(--accent-red)', marginBottom: '1rem' }} />
          <h2 style={{ color: 'var(--text-strong)', fontSize: '1.25rem', marginBottom: '0.5rem' }}>{t('shared.unavailable')}</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{error}</p>
          <a href="/" style={{
            display: 'inline-block', marginTop: '1.5rem', padding: '0.5rem 1.5rem',
            backgroundColor: 'var(--accent-red)', color: 'var(--text-strong)',
            textDecoration: 'none', fontWeight: 700, borderRadius: 'var(--radius-sm)', boxShadow: 'var(--shadow-accent)'
          }}>
            {t('shared.goToBindarr')}
          </a>
        </div>
      </div>
    );
  }

  const { location, compartments = [], owner } = data;
  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Logo size={34} />
        <div>
          <h1 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--text-strong)' }}>{location.name}</h1>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('shared.sharedBy')} {owner}</span>
        </div>
      </div>

      <ContainerPages location={location} compartments={compartments} cards={data.cards || []} artByPage={artByPage} />
      {JSON.stringify(data || {}).includes('"game":"riftbound"') && <RiotNotice style={{ textAlign: 'center', padding: '0 1rem 1.5rem' }} />}
    </div>
  );
}

export default SharedContainer;
