import { useState } from 'react';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { fetchJson } from '../../utils/request';

// The one key that points the other way: not a credential Bindarr uses to reach
// a service, but one something else uses to read Bindarr. The server keeps only
// its hash, so it is shown once, right after it is made, from this component's
// state -- never from the user object App keeps in localStorage. Lost, it is
// replaced, not recovered.
export default function AccessKey({ user, onUpdateUser, showToast, origin }) {
  const { t } = useT();
  // The read-only API key. The server keeps only its hash, so the key itself is
  // here only right after it is made, the one time it is shown; otherwise the
  // stored user object knows only that one exists.
  const hasAccessKey = !!user?.has_api_key;
  const [accessKey, setAccessKey] = useState('');
  const [accessKeyLoading, setAccessKeyLoading] = useState(false);

  // Create/rotate/revoke the read-only API key. Rotating and revoking both break
  // whatever is already using the old key, so both ask first. A new key is shown
  // from this component's state, once: it is never in the user object App stores,
  // and the server cannot show it again.
  const handleAccessKey = async (action) => {
    if (action === 'create' && hasAccessKey && !await ask({ title: t('settings.askNewKey'), text: t('settings.askNewKeyText'), yes: t('settings.accessRotate') })) return;
    if (action === 'revoke' && !await ask({ title: t('settings.askKeyOff'), text: t('settings.askKeyOffText'), yes: t('settings.accessRevoke') })) return;
    setAccessKeyLoading(true);
    try {
      const { data } = await fetchJson('/api/auth/api-key', { method: action === 'revoke' ? 'DELETE' : 'POST' });
      const next = action === 'revoke' ? '' : (data?.api_key || '');
      setAccessKey(next);
      onUpdateUser({ ...user, has_api_key: !!next });
      showToast(t(action === 'revoke' ? 'settings.accessRevoked' : 'settings.accessCreated'));
    } catch (err) {
      console.error(err);
      showToast(err.body?.error || t('settings.errAccessKey'), { error: true });
    } finally {
      setAccessKeyLoading(false);
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--border-glass)', paddingTop: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor="settings-access-key">{t('settings.accessTitle')}</label>
        {accessKey ? (
          <>
            <input
              id="settings-access-key"
              type="text"
              readOnly
              className="input-control"
              value={accessKey}
              onClick={(e) => e.target.select()}
              aria-describedby="settings-access-key-once"
              style={{ fontFamily: 'monospace', width: '100%' }}
            />
            <div id="settings-access-key-once" role="status" style={{ fontSize: '0.75rem', color: 'var(--accent-red)', marginTop: '0.35rem', lineHeight: 1.45 }}>
              {t('settings.accessShownOnce')}
            </div>
          </>
        ) : (
          <div id="settings-access-key" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            {t(hasAccessKey ? 'settings.accessIsSet' : 'settings.accessNone')}
          </div>
        )}
        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
          {t('settings.accessIntro')}
        </div>
        <pre style={{ margin: '0.4rem 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontFamily: 'monospace', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          {`curl -H "Authorization: Bearer ${accessKey || '<key>'}" ${origin}/api/stats/networth`}
        </pre>
        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>{t('settings.accessNetWorth')}</div>
      </div>

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={accessKeyLoading}
          onClick={() => handleAccessKey('create')}
          style={{ padding: '0.5rem 1rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
        >
          {accessKeyLoading ? (
            <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
          ) : t(hasAccessKey ? 'settings.accessRotate' : 'settings.accessCreate')}
        </button>
        {hasAccessKey && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={accessKeyLoading}
            onClick={() => handleAccessKey('revoke')}
            style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}
          >
            {t('settings.accessRevoke')}
          </button>
        )}
      </div>
    </div>
  );
}
