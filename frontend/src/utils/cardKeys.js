// The keys in a page of cards, whichever way it is drawn: arrows go from card to card,
// Space picks one, + and − have one copy more or fewer, Delete puts it in the trash (Enter
// opens it, as it does any button). A card is an element with `data-card`, its id; what is
// pressed to open it has `data-open`, on the card itself or inside it.

const opener = (card) => (card.matches('[data-open]') ? card : card.querySelector('[data-open]'));

// The card `key` goes to from the one at `at`. `boxes` are where the cards are ({ left, top }),
// in the order they are in: up and down go to the nearest one of the next line.
export function cardTo(boxes, at, key) {
  if (key === 'ArrowLeft') return at - 1;
  if (key === 'ArrowRight') return at + 1;
  const by = key === 'ArrowDown' ? 1 : -1;
  const from = boxes[at];
  let to = at + by;
  while (boxes[to] && Math.abs(boxes[to].top - from.top) < 4) to += by;
  if (!boxes[to]) return -1;
  const line = boxes[to].top;
  for (let i = to; boxes[i] && Math.abs(boxes[i].top - line) < 4; i += by) {
    if (Math.abs(boxes[i].left - from.left) < Math.abs(boxes[to].left - from.left)) to = i;
  }
  return to;
}

const BUTTON = { more: '.count-stepper button:last-child, .count-add, .set-plus', fewer: '.count-stepper button:first-child' };

// For onKeyDownCapture around the cards. `on` has a function for what this page does itself,
// each given the card's id: choose, more, fewer, trash. Without one, + and − press the
// card's own buttons.
export function cardKeys(e, on) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const card = e.target.closest?.('[data-card]');
  const inCell = e.target.dataset?.cell;
  if (!card || (e.target !== opener(card) && !inCell)) return;
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  const id = card.dataset.card;

  if (/^Arrow(Up|Down|Left|Right)$/.test(e.key)) {
    if (e.shiftKey) return;
    // In a table left and right go along the row, up and down stay in the column.
    if (card.matches('tr') && /Left|Right/.test(e.key)) {
      const stops = [...card.querySelectorAll('[data-open], [data-cell]')];
      stops[stops.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
      done();
      return;
    }
    const cards = [...e.currentTarget.querySelectorAll('[data-card]')];
    const next = cards[cardTo(cards.map(one => one.getBoundingClientRect()), cards.indexOf(card), e.key)];
    const stop = next && ((inCell && next.querySelector(`[data-cell="${inCell}"]`)) || opener(next));
    if (stop) { stop.focus(); done(); }
    return;
  }
  if (inCell || (e.repeat && e.key !== '+' && e.key !== '-')) return;
  if (e.key === ' ' && on.choose) { on.choose(id); done(); return; }
  const count = e.key === '+' ? 'more' : e.key === '-' ? 'fewer' : null;
  if (count) {
    if (on[count]) on[count](id);
    else card.querySelector(BUTTON[count])?.click();
    done();
  } else if (e.key === 'Delete' && on.trash) { on.trash(id); done(); }
}

// Focus on a card of the page, once it is drawn.
export function focusCard(id) {
  requestAnimationFrame(() => {
    const card = document.querySelector(`.tab-pane:not(.tab-pane-hidden) [data-card="${CSS.escape(String(id))}"]`);
    if (card) opener(card)?.focus();
  });
}
