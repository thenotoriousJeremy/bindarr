import { useT } from '../utils/i18n';
import { CONTACT_EMAIL, PRIVACY_URL, TERMS_URL } from '../utils/repo';

// Both stores want these where people can find them, before an account and after.
// `contact`: with the address, where there is nobody else to ask.
export default function LegalLinks({ className = 'finder-link', contact = false }) {
  const { t } = useT();
  return (
    <>
      <a className={className} href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">{t('legal.privacy')}</a>{' '}
      <a className={className} href={TERMS_URL} target="_blank" rel="noopener noreferrer">{t('legal.terms')}</a>{' '}
      {contact && <a className={className} href={`mailto:${CONTACT_EMAIL}`}>{t('legal.contact')}</a>}
    </>
  );
}
