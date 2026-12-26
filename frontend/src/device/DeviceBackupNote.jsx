import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { useT } from '../utils/i18n';
import { overCloudLimit } from '../utils/backupNote';

// When the last backup file was saved, and on Android whether the data has outgrown what
// the system backs up by itself.
export default function DeviceBackupNote({ savedAt }) {
  const { t, locale } = useT();
  const [tooBig, setTooBig] = useState(null);
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return undefined;
    let gone = false;
    import('./runtime.js')
      .then(m => m.databaseBytes())
      .then(bytes => { if (!gone) setTooBig(overCloudLimit(bytes)); })
      .catch(err => console.warn('Database size unknown:', err));
    return () => { gone = true; };
  }, []);
  return (
    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
      <p>{savedAt ? t('settings.backupLast', { date: new Date(savedAt).toLocaleDateString(locale, { dateStyle: 'medium' }) }) : t('settings.backupNever')}</p>
      {tooBig && <p role="alert" style={{ color: 'var(--accent-red)' }}>{t('settings.backupTooBig', { size: tooBig })}</p>}
    </div>
  );
}
