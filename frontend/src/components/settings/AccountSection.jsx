import { useState } from 'react';
import { UserX } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { ask } from '../../utils/ask';

// Deleting the account. Server mode only: on a phone alone there is nothing but its data.
export default function AccountSection({ user, onDeleted, showToast }) {
  const { t } = useT();
  const [proof, setProof] = useState('');
  const [busy, setBusy] = useState(false);
  // Single sign-on has no password here to ask for.
  const byName = !!user?.sso_only;

  const remove = async (e) => {
    e.preventDefault();
    if (!await ask({ title: t('account.askDelete'), text: t('account.askDeleteText'), yes: t('account.delete') })) return;
    setBusy(true);
    try {
      await sendJson('/api/account', 'DELETE', byName ? { username: proof } : { password: proof });
      onDeleted();
    } catch (err) {
      showToast(failureText(t, err, 'account.errDelete'), { error: true });
      setBusy(false);
    }
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <UserX size={20} aria-hidden="true" />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('account.delete')}</h3>
      </div>
      <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>{t('account.deleteHint')}</p>
      <form onSubmit={remove} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="delete-account-proof">{byName ? t('login.username') : t('settings.currentPassword')}</label>
          <input
            id="delete-account-proof"
            type={byName ? 'text' : 'password'}
            autoComplete={byName ? 'off' : 'current-password'}
            autoCapitalize="none"
            className="input-control"
            placeholder={byName ? user.username : undefined}
            value={proof}
            onChange={(e) => setProof(e.target.value)}
            required
            disabled={busy}
          />
        </div>
        <button type="submit" className="btn btn-danger" disabled={busy || !proof} style={{ alignSelf: 'flex-start' }}>{t('account.delete')}</button>
      </form>
    </div>
  );
}
