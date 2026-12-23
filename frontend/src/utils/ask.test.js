import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, ask, getQuestion, subscribeQuestion } from './ask.js';

test('a question is open until it is answered', async () => {
  let told = 0;
  const stop = subscribeQuestion(() => { told++; });
  const asked = ask({ title: 'Delete it?', yes: 'Delete' });
  assert.equal(getQuestion().title, 'Delete it?');
  answer(true);
  assert.equal(await asked, true);
  assert.equal(getQuestion(), null);
  assert.equal(told, 2);
  stop();
  answer(true);
  assert.equal(told, 2, 'nothing is open to answer');
});

test('a second question answers the first with no', async () => {
  const first = ask({ title: 'One?' });
  const second = ask({ title: 'Two?' });
  assert.equal(await first, false);
  assert.equal(getQuestion().title, 'Two?');
  answer(false);
  assert.equal(await second, false);
});
