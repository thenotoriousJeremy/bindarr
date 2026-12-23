import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, ask, askText, getQuestion, subscribeQuestion } from './ask.js';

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

test('a line of text is what was typed, or null', async () => {
  const typed = askText({ title: 'Rename', label: 'Name', value: 'Old', yes: 'Save' });
  assert.deepEqual(getQuestion().field, { label: 'Name', value: 'Old', max: undefined, optional: undefined });
  answer('New');
  assert.equal(await typed, 'New');
  const emptied = askText({ title: 'Rename', label: 'Name', optional: true });
  answer('');
  assert.equal(await emptied, '', 'empty is an answer too');
  const left = askText({ title: 'Rename', label: 'Name' });
  answer(false);
  assert.equal(await left, null);
});
