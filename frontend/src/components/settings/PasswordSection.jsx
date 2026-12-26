import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';

// Changing the password. Server mode only.
export default function PasswordSection({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (!currentPassword) {
      showToast(t('settings.errCurrentPassword'), { error: true });
      return;
    }
    if (password.length < 8) {
      showToast(t('login.errPasswordShort', { count: 8 }), { error: true });
      return;
    }
    if (password !== confirmPassword) {
      showToast(t('login.errPasswordMismatch'), { error: true });
      return;
    }

    setPasswordLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { current_password: currentPassword, password });
      if (data?.api_key_removed) onUpdateUser({ ...user, has_api_key: false });
      showToast(t(data?.api_key_removed ? 'settings.passwordUpdatedKey' : 'settings.passwordUpdated'));
      setCurrentPassword('');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      showToast(failureText(t, err, 'settings.errPasswordUpdate'), { error: true });
    } finally {
      setPasswordLoading(false);
    }
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <KeyRound size={20} style={{ color: 'var(--accent-yellow)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('login.password')}</h3>
      </div>

      <form onSubmit={handlePasswordChange} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="current-password">{t('settings.currentPassword')}</label>
          <input
            id="current-password"
            type="password"
            name="current-password"
            autoComplete="current-password"
            className="input-control"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            disabled={passwordLoading}
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="settings-new-password">{t('settings.newPassword')}</label>
          <input
            id="settings-new-password"
            type="password"
            name="new-password"
            autoComplete="new-password"
            className="input-control"
            placeholder={t('settings.newPasswordPlaceholder', { count: 8 })}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            disabled={passwordLoading}
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="settings-confirm-password">{t('login.confirmPassword')}</label>
          <input
            id="settings-confirm-password"
            type="password"
            name="confirm-password"
            autoComplete="new-password"
            className="input-control"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            disabled={passwordLoading}
          />
        </div>

        <button 
          type="submit" 
          className="btn btn-primary" 
          disabled={passwordLoading}
          style={{ padding: '0.6rem 1.2rem', alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
        >
          {passwordLoading ? (
            <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
          ) : t('settings.updatePassword')}
        </button>
      </form>
    </div>
  );
}
