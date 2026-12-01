import { Fragment, useState } from 'react';
import { HelpCircle, ExternalLink } from 'lucide-react';
import { useT } from '../utils/i18n';

// The cheat sheet under the boxes that take search syntax: a one-line hint that
// opens a short list of examples and, while Magic is in view, a link to
// Scryfall's full guide.
//
// `context` is which box it sits under, because each answers differently:
//   · search (the default): card search sends the query to Scryfall, so every
//     keyword in Scryfall's guide works there.
//   · deck: the deck builder's search of your Magic cards answers from the cached
//     cards, so only the Magic keywords below.
//   · collection: the collection screen answers from your copies: their own
//     keywords (condition, finish, price paid, tags, container...) for every
//     game, and the Magic keywords too while Magic cards are in view. `game` is
//     the game the screen is narrowed to; absent or '' is every game.
// What each one answers is shared/scryfallQuery.mjs.
//
// The examples are syntax, so they are not translated; what each one does is.
// `defaultOpen` starts the list open.

// Magic's keywords: [example, syntax.ex.<key>].
const MAGIC_EXAMPLES = [
  ['t:creature', 'type'],
  ['o:"draw a card"', 'oracle'],
  ['c:g   c=wu', 'color'],
  ['id:esper', 'identity'],
  ['cmc<=3   mv=even', 'manaValue'],
  ['m:{2}{G}', 'manaCost'],
  ['pow>=4   tou<pow   loy=3', 'stats'],
  ['r:rare   r>=u', 'rarity'],
  ['s:mh3   cn:123', 'set'],
  ['kw:flying', 'keyword'],
  ['is:foil', 'foil'],
  ['lang:ja', 'lang'],
  ['usd>5   eur<1', 'price'],
  ['-t:land', 'negate'],
  ['(c:r or c:g)', 'either'],
  ['"bolt"   !"Lightning Bolt"', 'exact'],
];

// In the collection, the copy examples below say these for every game.
const SAID_FOR_COPIES = new Set(['foil', 'lang', 'price', 'negate', 'either']);

// The collection's own keywords, about the copy rather than the card, which work
// for every game: [example, translation key].
const COPY_EXAMPLES = [
  ['cond>=lp', 'syntaxHelp.ex.condition'],
  ['finish:reverse', 'syntaxHelp.ex.finish'],
  ['is:foil   is:etched', 'syntaxHelp.ex.foil'],
  ['is:reverse   is:1st', 'syntaxHelp.ex.reverse'],
  ['is:trade   is:fav', 'syntaxHelp.ex.tradeFavorite'],
  ['is:graded   is:signed', 'syntaxHelp.ex.gradedSigned'],
  ['is:altered   is:misprint', 'syntaxHelp.ex.alteredMisprint'],
  ['is:proxy', 'syntaxHelp.ex.proxy'],
  ['is:unsorted   is:filed', 'syntaxHelp.ex.unsorted'],
  ['qty>=4', 'syntaxHelp.ex.quantity'],
  ['paid<5', 'syntaxHelp.ex.paid'],
  ['value>=10', 'syntaxHelp.ex.value'],
  ['gain>0', 'syntaxHelp.ex.gain'],
  ['note:gift', 'syntaxHelp.ex.note'],
  ['tag:"to grade"', 'syntaxHelp.ex.tag'],
  ['box:binder', 'syntaxHelp.ex.box'],
  ['added<30d   added>=2026-01', 'syntaxHelp.ex.added'],
  ['lang:ja', 'syntax.ex.lang'],
  ['usd>5   eur<1', 'syntax.ex.price'],
  ['-is:proxy', 'syntax.ex.negate'],
  ['(cond:nm or cond:lp)', 'syntax.ex.either'],
];

const codeStyle = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fontSize: '0.72rem',
  color: 'var(--text-strong)',
  background: 'var(--surface-3)',
  borderRadius: '4px',
  padding: '0.05rem 0.35rem',
  whiteSpace: 'pre',
};

const headingStyle = { margin: 0, fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-strong)' };

function ExampleList({ rows }) {
  const { t } = useT();
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '0.35rem 0.75rem', margin: 0, alignItems: 'baseline' }}>
      {rows.map(([example, key]) => (
        <Fragment key={key}>
          <dt style={{ margin: 0 }}><code style={codeStyle}>{example}</code></dt>
          <dd style={{ margin: 0, color: 'var(--text-secondary)' }}>{t(key)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function ScryfallSyntaxHelp({ context = 'search', game, defaultOpen = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(defaultOpen);
  const inCollection = context === 'collection';
  // Every box but a collection narrowed to another game has Magic cards in it.
  const showMagic = !inCollection || !game || game === 'mtg';
  // is:foil is the copy you own, except in card search, where it is the printing.
  const magicRows = MAGIC_EXAMPLES
    .filter(([, key]) => !inCollection || !SAID_FOR_COPIES.has(key))
    .map(([example, key]) => [example, `syntax.ex.${key === 'foil' ? (context === 'search' ? 'foilSearch' : 'foilCollection') : key}`]);
  const intro = inCollection ? 'syntaxHelp.intro' : (context === 'deck' ? 'syntax.introCollection' : 'syntax.introSearch');

  return (
    <div style={{ fontSize: '0.75rem', minWidth: 0 }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        title={t(inCollection ? 'syntaxHelp.toggleHint' : 'syntax.toggleHint')}
        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem', flexWrap: 'wrap', textAlign: 'left' }}
      >
        <HelpCircle size={13} />
        <span>{t(inCollection ? 'syntaxHelp.toggle' : 'syntax.toggle')}</span>
        <code style={codeStyle}>{inCollection ? 'cond>=lp is:foil' : 't:creature c:g cmc<=3'}</code>
      </button>

      {open && (
        <div role="note" style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--surface-1)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.4 }}>{t(intro)}</p>
          {inCollection && showMagic && <h4 style={headingStyle}>{t('syntaxHelp.copies')}</h4>}
          {inCollection && <ExampleList rows={COPY_EXAMPLES} />}
          {inCollection && showMagic && <h4 style={headingStyle}>{t('syntaxHelp.magic')}</h4>}
          {showMagic && <ExampleList rows={magicRows} />}
          {showMagic && (
            <>
              <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                {t(context === 'search' ? 'syntax.searchAll' : 'syntax.collectionOnly')}
              </p>
              <a
                href="https://scryfall.com/docs/syntax"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--accent-blue)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', width: 'fit-content' }}
              >
                {t('syntax.docs')} <ExternalLink size={11} />
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default ScryfallSyntaxHelp;
