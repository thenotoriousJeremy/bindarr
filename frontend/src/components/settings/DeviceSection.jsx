import { Smartphone, Server } from 'lucide-react';
import { isDemo } from '../../apiBase';
import { useT } from '../../utils/i18n';

// Device mode: where the collection lives, and the way back to a server.
export default function DeviceSection({ onLeaveDevice }) {
  const { t } = useT();
  const demo = isDemo();
  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <Smartphone size={20} style={{ color: 'var(--accent-blue)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.deviceTitle')}</h3>
      </div>
      <div style={{ background: 'var(--surface-1)', border: '1px solid var(--border-glass)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.5', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        {demo ? <span>{t('demo.about')}</span> : (
          <>
            <span>{t('settings.deviceIntro')}</span>
            <span>{t('settings.deviceBackupHint')}</span>
          </>
        )}
        <span>{t('settings.deviceLimits')}</span>
      </div>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={onLeaveDevice}
        style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
      >
        <Server size={14} />
        <span>{t(demo ? 'demo.leave' : 'settings.deviceConnectServer')}</span>
      </button>
    </div>
  );
}
