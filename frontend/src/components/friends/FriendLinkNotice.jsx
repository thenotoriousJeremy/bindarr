import { useEffect } from 'react';
import { Copy, UserPlus } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { copyText } from '../../utils/clipboard';
import { codeInHash, keepCode } from '../../utils/friendsView';
import { showToast } from '../../utils/toast';

// On the login screen, for somebody who opened the link in a friend code. Most of them have
// their Bindarr somewhere else, and this page is their friend's server: so it says to take
// the code there. Whoever has an account here just signs in, and the Friends page fills the
// code in.
//
// The name in the code is not shown. Anybody can write one, and this page is somebody
// else's front door.
export default function FriendLinkNotice() {
  const { t } = useT();
  const code = codeInHash(window.location.hash);
  useEffect(() => { keepCode(window.location.hash); }, []);
  if (!code) return null;
  const copy = async () => {
    if (await copyText(code)) showToast(t('friends.codeCopied')); else showToast(t('lists.errCopy'), { error: true });
  };
  return (
    <div role="note" style={{ marginBottom: '1.5rem', padding: '0.9rem 1rem', background: 'var(--surface-2)', border: '1px solid var(--border-glass-hover)', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem', lineHeight: 1.5 }}>
      <strong style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-strong)' }}><UserPlus size={16} aria-hidden="true" /> {t('friends.linkTitle')}</strong>
      <p style={{ margin: '0.4rem 0 0.7rem', color: 'var(--text-secondary)' }}>{t('friends.linkHint')}</p>
      <button type="button" className="btn btn-secondary" onClick={copy}><Copy size={16} aria-hidden="true" /> {t('friends.copyCode')}</button>
    </div>
  );
}
