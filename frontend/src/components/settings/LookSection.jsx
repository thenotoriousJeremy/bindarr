import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../utils/i18n';
import { gameLabel } from '../../utils/games';
import { useShownGames } from '../../utils/currentGame';
import { LOOKS, PLAINS, SIZES, lessMovement, lookFor, setLessMovement, setLook, setTextSize, textSize, useLookChoice } from '../../utils/look';
import { saveUiPrefs, storedPrefs } from '../../utils/uiPrefs';
import { apiErrorText } from '../../utils/apiError';
import NavTabsSettings from '../NavTabsSettings';
import FeedSwitch from './FeedSwitch';
import SettingsSwitch from './SettingsSwitch';
import LanguageChoice from './LanguageChoice';

// The app, very small: its top, its tabs and three cards, in one of the looks.
function LookPicture({ look }) {
  return (
    <span className="look-picture" data-look={look} aria-hidden="true">
      <span className="look-head"><i /><b /></span>
      <span className="look-tabs"><i /><i className="on" /><i /><i /></span>
      <span className="look-cards"><i /><i /><i /></span>
    </span>
  );
}

const MODES = [
  { mode: 'game', looks: ['pokemon', 'mtg', 'lorcana'] },
  { mode: 'plain', looks: ['light', 'dark'] },
  { mode: 'one', looks: null },
];

// Settings' first section: the look (utils/look.js), the tabs, the size of the text, less
// movement and the language.
export default function LookSection({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const id = useId();
  const choice = useLookChoice();
  const games = useShownGames();
  const [size, setSize] = useState(textSize);
  const [still, setStill] = useState(lessMovement);
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  // It is on already; a save that fails keeps it in this browser and only says so.
  const choose = (change) => {
    setLook(change);
    saveUiPrefs(user, storedPrefs(['look']))
      .then(ui_prefs => { if (ui_prefs) onUpdateUser({ ...userRef.current, ui_prefs }); })
      .catch(err => showToast(apiErrorText(t, err.body, 'common.errSave'), { error: true }));
  };

  const plain = (
    <select id={`${id}-plain`} className="select-control" value={choice.plain} onChange={(e) => choose({ plain: e.target.value })}>
      {PLAINS.map(value => <option key={value} value={value}>{t(`look.plain.${value}`)}</option>)}
    </select>
  );
  const first = games.slice(0, 3);

  return (
    <>
      <h3 className="look-title">{t('account.look')}</h3>

      <div className="look-modes" role="radiogroup" aria-label={t('account.look')}>
        {MODES.map(({ mode, looks }) => (
          <label key={mode} className="look-mode">
            <span className="look-pictures">
              {(looks || [choice.one]).map((look, i) => <LookPicture key={look} look={mode === 'game' && first[i] ? lookFor({ ...choice, mode: 'game' }, first[i], false).look : look} />)}
            </span>
            <span className="look-mode-name">
              <input type="radio" name={`${id}-mode`} checked={choice.mode === mode} onChange={() => choose({ mode })} />
              <span><b>{t(mode === 'one' ? 'look.forAll' : `look.${mode}`)}</b><small>{t(`look.${mode}Hint`, { count: LOOKS.length })}</small></span>
            </span>
          </label>
        ))}
      </div>

      <div className="glass-panel look-panel">
        {choice.mode === 'game' && (
          <>
            <h4>{t('look.yourGames')}</h4>
            {games.map(game => (
              <div key={game} className="look-row">
                <LookPicture look={lookFor({ ...choice, mode: 'game' }, game, window.matchMedia?.('(prefers-color-scheme: dark)').matches).look} />
                <label htmlFor={`${id}-${game}`}>{gameLabel(game)}</label>
                <select id={`${id}-${game}`} className="select-control" value={choice.games[game] || game} onChange={(e) => choose({ games: { ...choice.games, [game]: e.target.value } })}>
                  {/* Custom has no look of its own: it is plain, as chosen below. */}
                  <option value={game}>{LOOKS.includes(game) ? t('look.own', { look: t(`look.name.${game}`) }) : t(`look.plain.${choice.plain}`)}</option>
                  {LOOKS.filter(look => look !== game).map(look => <option key={look} value={look}>{t(`look.name.${look}`)}</option>)}
                </select>
              </div>
            ))}
            <div className="look-row">
              <LookPicture look={lookFor(choice, '', window.matchMedia?.('(prefers-color-scheme: dark)').matches).look} />
              <label htmlFor={`${id}-plain`}>{t('game.all')}</label>
              {plain}
            </div>
          </>
        )}
        {choice.mode === 'plain' && (
          <div className="look-row">
            <label htmlFor={`${id}-plain`}>{t('look.lightOrDark')}</label>
            {plain}
          </div>
        )}
        {choice.mode === 'one' && (
          <div className="look-all" role="radiogroup" aria-label={t('look.forAll')}>
            {LOOKS.map(look => (
              <label key={look}>
                <LookPicture look={look} />
                <span><input type="radio" name={`${id}-one`} checked={choice.one === look} onChange={() => choose({ one: look })} /> {t(`look.name.${look}`)}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {user?.ui_prefs !== undefined && (
        <div className="glass-panel look-panel">
          <NavTabsSettings user={user} onUpdateUser={onUpdateUser} showToast={showToast} />
          <FeedSwitch showToast={showToast} />
        </div>
      )}

      <div className="glass-panel look-panel">
        <div className="look-row">
          <span id={`${id}-size`} className="look-row-name">{t('look.textSize')}</span>
          <span className="look-sizes" role="group" aria-labelledby={`${id}-size`}>
            {SIZES.map(value => (
              <button key={value} type="button" className="finder-chip" aria-pressed={size === value} onClick={() => { setTextSize(value); setSize(value); }}>{t(`look.size.${value}`)}</button>
            ))}
          </span>
        </div>
        <SettingsSwitch label={t('look.still')} hint={t('look.stillHint')} checked={still} onChange={(on) => { setLessMovement(on); setStill(on); }} />
        <LanguageChoice />
      </div>
    </>
  );
}
