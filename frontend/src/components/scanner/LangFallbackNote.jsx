import { TriangleAlert } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { langInText } from '../../utils/languages';

// The right card in the wrong language. Korean, Japanese and Chinese Pokémon sets are
// releases of their own and not the English ones translated, so where only an English
// catalog knows the card there is none in its language to show instead (scanMatch.js). Said
// wherever such a card is shown. The copy is still recorded in the language scanned.
export default function LangFallbackNote({ card }) {
  const { t } = useT();
  if (!card?.langFallback) return null;
  return <small className="scan-lang"><TriangleAlert size={13} aria-hidden="true" /> {t('scan.langFallbackArt', { lang: langInText(card.langFallback) })}</small>;
}
