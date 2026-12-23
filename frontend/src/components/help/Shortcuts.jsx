import { Fragment } from 'react';
import { useT } from '../../utils/i18n';

const CTRL = /mac|iphone|ipad/i.test(navigator.platform || '') ? '⌘' : 'Ctrl';

// Only the ones there are (utils/useShortcuts.js, utils/cardKeys.js, finder/Finder.jsx, card/CardPanel.jsx). A list of several
// ways is an "or".
const keysOf = (tabs) => [
  ['help.keysAnywhere', [
    ['help.keyFind', ['/'], [CTRL, 'K']],
    ['help.keyAdd', ['A']],
    ['help.keyTabs', ['1', '…', String(tabs)]],
    ['help.keyClose', ['Esc']],
    ['help.keyList', ['?']],
  ]],
  ['help.keysSearch', [
    ['help.keyMove', ['↑', '↓']],
    ['help.keyAddOne', ['+']],
    ['help.keyPrintings', ['→']],
    ['help.keyOpen', ['Enter']],
    ['help.keyLeave', ['Esc']],
  ]],
  ['help.keysPage', [
    ['help.keyMove', ['←', '↑', '↓', '→']],
    ['help.keyOpen', ['Enter']],
    ['help.keyPick', ['Space']],
    ['help.keyCount', ['+'], ['−']],
    ['help.keyTrash', ['Delete']],
  ]],
  ['help.keysCard', [
    ['help.keyStep', ['←'], ['→']],
    ['help.keyZoom', ['F']],
    ['help.keyEdit', ['E']],
  ]],
];

// Every key there is. `tabs`: how many tabs there are to go to.
export default function Shortcuts({ tabs }) {
  const { t } = useT();
  return (
    <>
      <p className="help-hint">{t('help.keysHint')}</p>
      {keysOf(tabs).map(([title, keys]) => (
        <section key={title} className="help-keys">
          <h3>{t(title)}</h3>
          <dl>
            {keys.map(([what, ...ways]) => (
              <div key={what}>
                <dt>{t(what)}</dt>
                <dd>
                  {ways.map((way, i) => (
                    <Fragment key={way.join()}>
                      {i > 0 && <span>{t('help.or')}</span>}
                      {way.map(key => (key === '…' ? <span key={key}>{key}</span> : <kbd key={key}>{key}</kbd>))}
                    </Fragment>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}
