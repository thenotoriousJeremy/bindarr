import { useState, useEffect } from 'react';
import { ShieldAlert, Share2, Clipboard, RefreshCw, Check } from 'lucide-react';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { copyText } from '../../utils/clipboard';
import { linkLook, useShownLook } from '../../utils/look';
import { failureText } from '../../utils/apiError';
import { tradesEnabledFor } from '../../utils/tradeAccess';
import { fetchJson, sendJson } from '../../utils/request';
import { useShownTrigger } from '../../utils/useShownTrigger';
import SettingsSwitch from './SettingsSwitch';

// The public share links and who else may see or trade with this account.
// Server mode only.
export default function SharingSection({ active, statsTrigger, user, onUpdateUser, showToast, origin }) {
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
      setShareEnabled(!checked); // Revert
      showToast(failureText(t, err, 'common.errSave'), { error: true });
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
      showToast(t('common.saved'));
    } catch (err) {
      setShareLocations(!checked);
      showToast(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setShareLoading(false);
    }
  };

  // The same save as the two sharing switches, and the same way back into the
  // stored profile (onUpdateUser), so Trades follows at once.
  const handleTradesToggle = async (checked) => {
    setTradesEnabled(checked);
    setTradesLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { trades_enabled: checked });
      onUpdateUser(data.user);
      showToast(t(checked ? 'settings.tradesOn' : 'settings.tradesOff'));
    } catch (err) {
      setTradesEnabled(!checked);
      showToast(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setTradesLoading(false);
    }
  };

  const handleRegenerateToken = async () => {
    if (!await ask({ title: t('settings.askLinks'), text: t('settings.askLinksText'), yes: t('settings.regenerateLink') })) return;

    setShareLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { regenerate_share_token: true });
      onUpdateUser(data.user);
      showToast(t('settings.tokenRegenerated'));
    } catch (err) {
      showToast(failureText(t, err, 'settings.errRegenerate'), { error: true });
    } finally {
      setShareLoading(false);
    }
  };

  const look = useShownLook();
  const linked = linkLook();
  const themeQuery = linked ? `&theme=${linked}` : '';
  const shareUrl = `${origin}/share/${user?.share_token}${linked ? `?theme=${linked}` : ''}`;
  const tradeUrl = `${origin}/share/${user?.share_token}?list=trade${themeQuery}`;
  const wishlistUrl = `${origin}/share/${user?.share_token}?list=wishlist${themeQuery}`;

  const [copiedType, setCopiedType] = useState(''); // 'collection', 'trade', 'wishlist'

  const copyToClipboard = (url, type) => {
    copyText(url).then((ok) => {
      if (!ok) return showToast(t('lists.errCopy'), { error: true });
      setCopiedType(type);
      showToast(t('settings.copied.collection'));
      setTimeout(() => setCopiedType(''), 2000);
    });
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <Share2 size={20} style={{ color: 'var(--accent-blue)' }} />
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
            <label htmlFor="share-shareUrl">{t('settings.linkCollection')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                id="share-shareUrl" 
                className="input-control" 
                value={shareUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'var(--surface-2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" aria-label={`${t('common.copy')}: ${t('settings.linkCollection')}`} onClick={() => copyToClipboard(shareUrl, 'collection')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'collection' ? <Check size={14} style={{ color: 'var(--accent-green)' }} /> : <Clipboard size={14} />}
                <span>{t('common.copy')}</span>
              </button>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="share-tradeUrl">{t('settings.linkTrade')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                id="share-tradeUrl" 
                className="input-control" 
                value={tradeUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'var(--surface-2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" aria-label={`${t('common.copy')}: ${t('settings.linkTrade')}`} onClick={() => copyToClipboard(tradeUrl, 'trade')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'trade' ? <Check size={14} style={{ color: 'var(--accent-green)' }} /> : <Clipboard size={14} />}
                <span>{t('common.copy')}</span>
              </button>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="share-wishlistUrl">{t('settings.linkWishlist')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                id="share-wishlistUrl" 
                className="input-control" 
                value={wishlistUrl} 
                readOnly 
                style={{ flex: 1, minWidth: 0, backgroundColor: 'var(--surface-2)', color: 'var(--text-secondary)', cursor: 'default' }}
              />
              <button className="btn btn-secondary" aria-label={`${t('common.copy')}: ${t('settings.linkWishlist')}`} onClick={() => copyToClipboard(wishlistUrl, 'wishlist')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                {copiedType === 'wishlist' ? <Check size={14} style={{ color: 'var(--accent-green)' }} /> : <Clipboard size={14} />}
                <span>{t('common.copy')}</span>
              </button>
            </div>
          </div>

          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            {/* The three query strings go in as placeholders rather than as
                <code> elements: that keeps the sentence one translatable unit
                and stops a translator from accidentally localising a URL. */}
            {t('settings.themeTip', {
              theme: t(`look.name.${look}`),
              lcars: 'theme=lcars',
              light: 'theme=light',
              dark: 'theme=dark',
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
                      aria-label={`${t('common.copy')}: ${loc.name}`}
                      onClick={() => copyToClipboard(`${origin}/share/${user?.share_token}?container=${loc.id}${themeQuery}`, `container-${loc.id}`)}
                      style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}
                    >
                      {copiedType === `container-${loc.id}` ? <Check size={14} style={{ color: 'var(--accent-green)' }} /> : <Clipboard size={14} />}
                      <span>{t('common.copy')}</span>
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
          in Trades or send you offers, and you cannot send any. */}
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
