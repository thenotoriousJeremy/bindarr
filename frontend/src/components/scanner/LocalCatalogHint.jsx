import { X, Zap } from 'lucide-react';
import { useT } from '../../utils/i18n';

// A ready-made catalog answers the scans, and one built on this server would be faster
// (useScanSettings.js). Said until it is closed, or one is built.
export default function LocalCatalogHint({ onDismiss }) {
  const { t } = useT();
  return (
    <div className="scan-tip">
      <Zap size={18} aria-hidden="true" />
      <p>{t('scan.localCatalogSpeedHint')}</p>
      <button type="button" className="finder-tool" onClick={onDismiss} aria-label={t('common.close')}><X size={16} aria-hidden="true" /></button>
    </div>
  );
}
