import { useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import CardImage from '../CardImage';
import MenuButton from '../MenuButton';
import ScryfallSyntaxHelp from '../ScryfallSyntaxHelp';
import { useT } from '../../utils/i18n';
import { displayName } from '../../utils/languages';
import { translateJapaneseName, loadNameDictionaries, hasJapaneseText } from '../../utils/langHelper';
import { syntaxErrorText } from '../../utils/scryfallSyntax';
import { fetchJson, LatestRequest } from '../../utils/request';
import { coloursOf } from '../../utils/deckView';
import { ownedCardsUrl, groupOwnedCards } from './ownedCards';

// "Find a card" beside an open deck: the user's own cards, or every card with
// "Only mine" off, and "Put in". What goes in is the open board's.
export default function DeckFinder({ game, board, inDeck, blocked, saving, onPut, onPreview, showToast }) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null); // null: nothing asked yet
  const [searching, setSearching] = useState(false);
  const [onlyMine, setOnlyMine] = useState(true);
  const [colour, setColour] = useState('');
  const [cost, setCost] = useState('');
  // "Only mine" and a new name can be quicker than the answers: only the last counts.
  const latest = useRef(null);
  if (!latest.current) latest.current = new LatestRequest();

  const search = async (mine = onlyMine) => {
    if (!mine && !query.trim()) { latest.current.cancel(); setSearching(false); setResults(null); return; }
    const request = latest.current.begin();
    const { signal } = request;
    try {
      setSearching(true);
      if (!query.trim()) {
        const { data } = await fetchJson(ownedCardsUrl(game), { signal });
        if (request.isLatest()) setResults(groupOwnedCards(data));
      } else {
        // The name maps are fetched on first use; a Japanese query waits for them.
        if (game !== 'mtg' && hasJapaneseText(query)) await loadNameDictionaries().catch(() => {});
        const name = game === 'mtg' ? query : (translateJapaneseName(query) || query);
        const { data } = await fetchJson(`/api/search?name=${encodeURIComponent(name)}&scope=${mine ? 'collection' : 'database'}&game=${game}`, { signal });
        if (request.isLatest()) setResults(data);
      }
    } catch (err) {
      if (!request.isLatest()) return;
      // Magic's box takes Scryfall syntax; a query it cannot use says why.
      if (err.status === 400 && err.body?.code) showToast(syntaxErrorText(t, err.body), { error: true });
      else if (err.status === 429) showToast(t('apiError.rateLimited'), { error: true });
      else { console.error(err); showToast(t('deck.errSearch'), { error: true }); }
    } finally {
      if (request.isLatest()) setSearching(false);
    }
  };

  const colours = [...new Set((results || []).flatMap(c => coloursOf(c, game)))].sort();
  const costs = [...new Set((results || []).filter(c => c.cmc != null).map(c => Number(c.cmc)))].sort((a, b) => a - b);
  const colourName = (c) => (game === 'mtg' ? t(`deck.mtgColor.${c}`) : c);
  const shown = (results || []).filter(c => (!colour || coloursOf(c, game).includes(colour)) && (cost === '' || Number(c.cmc) === cost));

  // A filter on what was found, chosen from a menu off its chip.
  const filter = (value, none, any, choices, set, label) => (choices.length > 0 || value !== none) && (
    <MenuButton label={any} buttonClassName={`finder-chip${value !== none ? ' filter-chip' : ''}`}
      groups={[{ items: [{ key: 'any', label: any, onSelect: () => set(none) }, ...choices.map(c => ({ key: String(c), label: label(c), onSelect: () => set(c) }))] }]}>
      {value === none ? any : label(value)}
    </MenuButton>
  );

  return (
    <section className="glass-panel deck-finder" aria-label={t('deck.findCard')}>
      <form onSubmit={(e) => { e.preventDefault(); search(); }} role="search">
        <input type="text" className="input-control" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('deck.findCard')} aria-label={t('deck.findCard')} />
        {(query || results) && (
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => { latest.current.cancel(); setSearching(false); setQuery(''); setResults(null); setColour(''); setCost(''); }} aria-label={t('common.clearSearch')} title={t('common.clearSearch')}>
            <X size={16} aria-hidden="true" />
          </button>
        )}
        <button type="submit" className="btn btn-secondary btn-icon-only" aria-label={t('common.search')} title={t('common.search')}>
          <Search size={16} aria-hidden="true" />
        </button>
      </form>
      {game === 'mtg' && <ScryfallSyntaxHelp context="deck" />}

      {searching ? <div className="spinner" style={{ margin: '1rem auto' }} /> : results && (
        shown.length ? (
          <ul className="deck-results">
            {shown.map(card => {
              const owned = card.owned_qty || 0;
              const inIt = inDeck(card.id);
              const why = blocked(card) || (onlyMine && inIt >= owned ? t('deck.notEnoughOwned') : null);
              return (
                <li key={card.id}>
                  <button type="button" className="deck-thumb" onClick={() => onPreview(card)} title={t('deck.previewArt')} aria-label={`${t('deck.previewArt')}: ${displayName(card)}`}>
                    <CardImage card={card} alt="" loading="lazy" />
                  </button>
                  <span className="deck-name">
                    <span>{displayName(card)}</span>
                    <small>{card.set_name} · #{card.number}</small>
                    <small>{inIt ? t('deck.haveIn', { count: owned, inDeck: inIt }) : t('panel.have', { count: owned })}</small>
                  </span>
                  <button type="button" className="btn btn-secondary" disabled={saving || !!why} title={why || t(board === 'side' ? 'deck.addOneSide' : 'pick.deck')}
                    onClick={() => onPut(card, !onlyMine)}>
                    {t('common.add')}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p className="home-note">{t('deck.nothingFound')}</p>
      )}
      {!searching && !results && onlyMine && <button type="button" className="finder-link" onClick={() => search(true)}>{t('deck.showMine')}</button>}

      <div className="deck-finder-chips">
        <button type="button" className="finder-chip" aria-pressed={onlyMine} onClick={() => { setOnlyMine(!onlyMine); if (results || query) search(!onlyMine); }}>{t('find.onlyMine')}</button>
        {filter(colour, '', t('deck.anyColour'), colours, setColour, colourName)}
        {filter(cost, '', t('deck.anyCost'), costs, setCost, (value) => t('deck.costs', { value }))}
      </div>
      {!onlyMine && <p className="home-note">{t('deck.unownedNote')}</p>}
    </section>
  );
}
