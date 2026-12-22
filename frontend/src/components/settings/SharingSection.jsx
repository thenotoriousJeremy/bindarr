import { useState, useEffect } from 'react';
import { ShieldAlert, Share2, Clipboard, RefreshCw, Check } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { tradesEnabledFor } from '../../utils/tradeAccess';
import { fetchJson, sendJson, ApiError } from '../../utils/request';
import { useShownTrigger } from '../../utils/useShownTrigger';
import SettingsSwitch from './SettingsSwitch';

// The public share links and who else may see or trade with this account.
// Server mode only.
export default function SharingSection({ active, statsTrigger, user, onUpdateUser, showToast, origin, theme }) {
  const { t } = useT();
  const [shareEnabled, setShareEnabled] = useState(user?.share_enabled === 1);
  const [shareLocations, setShareLocations] = useState(user?.share_locations === 1);
  const [shareLoading, setShareLoading] = useState(false);
  const [containers, setContainers] = useState([]);
  const [tradesEnabled, setTradesEnabled] = useState(() => tradesEnabledFor(user));
  const [tradesLoading, setTradesLoading] = useState(false);

  const shownTrigger = useShownTrigger(statsTrigger, active);
  // Containers to offer share links for. Only fetched once both share toggles are
  // on, because that is the only state the links work in, and again when this
  // tab is shown after a change elsewhere (a container added in Storage).
  useEffect(() => {
    if (!shareEnabled || !shareLocations) { setContainers([]); return; }
    fetchJson('/api/locations')
      .then(({ data }) => setContainers(Array.isArray(data) ? data : []))
      .catch(() => setContainers([]));
  }, [shareEnabled, shareLocations, shownTrigger]);

  useEffect(() => {
    if (user) {
      setShareEnabled(user.share_enabled === 1 || user.share_enabled === true);
      setShareLocations(user.share_locations === 1 || user.share_locations === true);
      setTradesEnabled(tradesEnabledFor(user));
    }
  }, [user]);

  const handleShareToggle = async (checked) => {
    setShareEnabled(checked);
    setShareLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { share_enabled: checked });
      onUpdateUser(data.user);
      showToast(t(checked ? 'settings.sharingOn' : 'settings.sharingOff'));
    } catch (err) {
      console.error(err);
      setShareEnabled(!checked); // Revert
      showToast(t(err instanceof ApiError ? 'settings.errSharing' : 'settings.errSharingGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  const handleLocationsToggle = async (checked) => {
    setShareLocations(checked);
    setShareLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { share_locations: checked });
      onUpdateUser(data.user);
      showToast(t(checked ? 'settings.locationsOn' : 'settings.locationsOff'));
    } catch (err) {
      console.error(err);
      setShareLocations(!checked);
      showToast(t(err instanceof ApiError ? 'settings.errLocations' : 'settings.errLocationsGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  // The same save as the two sharing switches, and the same way back into the
  // stored profile (onUpdateUser), so Trades & Gifts follows at once.
  const handleTradesToggle = async (checked) => {
    setTradesEnabled(checked);
    setTradesLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { trades_enabled: checked });
      onUpdateUser(data.user);
      showToast(t(checked ? 'settings.tradesOn' : 'settings.tradesOff'));
    } catch (err) {
      console.error(err);
      setTradesEnabled(!checked);
      showToast(err instanceof ApiError ? apiErrorText(t, err.body, 'settings.errTrades') : t('settings.errTradesGeneric'));
    } finally {
      setTradesLoading(false);
    }
  };

  const handleRegenerateToken = async () => {
    if (!window.confirm(t('settings.confirmRegenerate'))) {
      return;
    }

    setShareLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { regenerate_share_token: true });
      onUpdateUser(data.user);
      showToast(t('settings.tokenRegenerated'));
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'settings.errRegenerate' : 'settings.errRegenerateGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  const activeTheme = theme || localStorage.getItem('theme') || 'dark';
  const themeQuery = activeTheme !== 'dark' ? `&theme=${encodeURIComponent(activeTheme)}` : '';
  const shareUrl = `${origin}/share/${user?.share_token}${activeTheme !== 'dark' ? `?theme=${encodeURIComponent(activeTheme)}` : ''}`;
  const tradeUrl = `${origin}/share/${user?.share_token}?list=trade${themeQuery}`;
  const wishlistUrl = `${origin}/share/${user?.share_token}?list=wishlist${themeQuery}`;

  const [copiedType, setCopiedType] = useState(''); // 'collection', 'trade', 'wishlist'

  // messageType is separate from type because the per-container rows key their
  // "copied" tick by container id, while sharing one toast message.
  const copyToClipboard = (url, type, messageType = type) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedType(type);
      showToast(t(`settings.copied.${messageType}`));
      setTimeout(() => setCopiedType(''), 2000);
    }).catch(() => {
      showToast(t('settings.errCopy'));
    });
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <Share2 size={20} style={{ color: 'var(--accent-red)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.sharingTitle')}</h3>
      </div>

      <SettingsSwitch
        label={t('settings.shareLibrary')}
        hint={t('settings.shareLibraryHint')}
        checked={shareEnabled}
        onChange={handleShareToggle}
        disabled={shareLoading}
      />

      {shareEnabled && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>{t('settings.linkCollection')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                className="input-control" 
                value={shareUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" onClick={() => copyToClipboard(shareUrl, 'collection')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'collection' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                <span>{t('settings.copy')}</span>
              </button>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>{t('settings.linkTrade')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                className="input-control" 
                value={tradeUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" onClick={() => copyToClipboard(tradeUrl, 'trade')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'trade' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                <span>{t('settings.copy')}</span>
              </button>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>{t('settings.linkWishlist')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                className="input-control" 
                value={wishlistUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" onClick={() => copyToClipboard(wishlistUrl, 'wishlist')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'wishlist' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                <span>{t('settings.copy')}</span>
              </button>
            </div>
          </div>

          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            {/* The three query strings go in as placeholders rather than as
                <code> elements: that keeps the sentence one translatable unit
                and stops a translator from accidentally localising a URL. */}
            💡 <strong>{t('settings.tipLabel')}</strong> {t('settings.themeTip', {
              theme: activeTheme,
              lcars: '?theme=lcars',
              light: '?theme=light',
              dark: '?theme=dark',
            })}
          </div>

          <SettingsSwitch
            label={t('settings.showLocations')}
            hint={t('settings.showLocationsHint')}
            checked={shareLocations}
            onChange={handleLocationsToggle}
            disabled={shareLoading}
          />

          {/* A container link opens that binder or box as itself — pockets
              and pages, or box rows — rather than as a flat card list, which
              is why it needs the locations toggle above to be on. */}
          {shareLocations && containers.length > 0 && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>{t('settings.linkContainer')}</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {containers.map(loc => (
                  <div key={loc.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ flex: 1, fontSize: '0.8rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {loc.name}
                    </span>
                    <button
                      className="btn btn-secondary"
                      onClick={() => copyToClipboard(`${origin}/share/${user?.share_token}?container=${loc.id}${themeQuery}`, `container-${loc.id}`, 'container')}
                      style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}
                    >
                      {copiedType === `container-${loc.id}` ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                      <span>{t('settings.copy')}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
            <button
              className="btn btn-secondary"
              onClick={handleRegenerateToken}
              disabled={shareLoading}
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
            >
              <RefreshCw size={12} className={shareLoading ? 'spin-animation' : ''} />
              <span>{t('settings.regenerateLink')}</span>
            </button>
          </div>
        </div>
      )}

      {!shareEnabled && (
        <div style={{ display: 'flex', gap: '0.5rem', background: 'rgba(255, 71, 71, 0.05)', border: '1px solid rgba(255,71,71,0.1)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
          <ShieldAlert size={16} style={{ color: 'var(--accent-red)', flexShrink: 0 }} />
          <span>{t('settings.privateNotice')}</span>
        </div>
      )}

      {/* Trading with other members is opt-in. Off, nobody can find you
          in Trades & Gifts or send you offers, and you cannot send any. */}
      <SettingsSwitch
        label={t('settings.allowTrades')}
        hint={t('settings.allowTradesHint')}
        checked={tradesEnabled}
        onChange={handleTradesToggle}
        disabled={tradesLoading}
      />
    </div>
  );
}
