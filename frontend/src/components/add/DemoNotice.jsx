import { Camera } from 'lucide-react';
import { useT } from '../../utils/i18n';

// The demo has no server, which this page cannot do without.
export default function DemoNotice() {
  const { t } = useT();
  return (
    <div className="glass-panel" style={{ maxWidth: '520px', margin: '2rem auto', padding: '2rem', textAlign: 'center' }}>
      <Camera size={40} aria-hidden="true" style={{ color: 'var(--accent-yellow)', marginBottom: '1rem' }} />
      <h2 style={{ fontSize: '1.2rem', color: 'var(--text-strong)', marginBottom: '0.75rem' }}>{t('demo.unavailableTitle')}</h2>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>{t('demo.unavailableBody')}</p>
    </div>
  );
}
