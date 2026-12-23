import test from 'node:test';
import assert from 'node:assert/strict';
import { cardKeys, cardTo } from './cardKeys.js';

// Two lines of three, and one of two.
const boxes = [[0, 0], [100, 0], [200, 0], [0, 150], [100, 150], [200, 150], [0, 300], [100, 300]].map(([left, top]) => ({ left, top }));

test('arrows go to the card beside, above or below', () => {
  assert.equal(cardTo(boxes, 1, 'ArrowRight'), 2);
  assert.equal(cardTo(boxes, 2, 'ArrowRight'), 3, 'on to the next line');
  assert.equal(cardTo(boxes, 1, 'ArrowDown'), 4);
  assert.equal(cardTo(boxes, 4, 'ArrowUp'), 1);
  assert.equal(cardTo(boxes, 0, 'ArrowDown'), 3);
  assert.equal(cardTo(boxes, 5, 'ArrowDown'), 7, 'the nearest of a shorter line');
  assert.equal(cardTo(boxes, 1, 'ArrowUp'), -1);
  assert.equal(cardTo(boxes, 7, 'ArrowDown'), -1);
});

test('a key does what the page says, for the card it is pressed on', () => {
  const card = { dataset: { card: '7' }, matches: (s) => s === '[data-open]', closest: () => card, querySelector: () => null };
  const did = [];
  const on = { choose: (id) => did.push(['choose', id]), more: (id) => did.push(['more', id]), fewer: (id) => did.push(['fewer', id]), trash: (id) => did.push(['trash', id]) };
  const press = (key, extra = {}) => {
    let stopped = false;
    cardKeys({ key, target: card, currentTarget: null, preventDefault: () => { stopped = true; }, stopPropagation() {}, ...extra }, on);
    return stopped;
  };
  assert.ok(press(' ') && press('+') && press('-') && press('Delete'));
  assert.deepEqual(did, [['choose', '7'], ['more', '7'], ['fewer', '7'], ['trash', '7']]);
  assert.equal(press('Enter'), false, 'left to the button');
  assert.equal(press('+', { ctrlKey: true }), false, 'the browser zooms');
  assert.equal(press(' ', { repeat: true }), false, 'held down');
  assert.equal(press('Delete', { target: { closest: () => card, dataset: {} } }), false, 'a button on the card');
  assert.equal(did.length, 4);
});
