import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, getQuestion, subscribeQuestion } from './ask.js';
import { fullBackup, restoreBackup } from './fullBackup.js';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const t = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

test('a full backup is told from a list of cards', () => {
  assert.deepEqual(fullBackup('{"format":"bindarr-backup","data":{}}'), { format: 'bindarr-backup', data: {} });
  for (const other of ['[{"name":"Sol Ring"}]', '{"cards":[]}', 'null', '1 Sol Ring', '']) assert.equal(fullBackup(other), null, other);
});

// What putting one back does, with the person's `yes` and the server's answer.
async function restore(yes, status, body) {
  const said = [];
  const sent = [];
  let done = 0;
  const [fetchBefore, logBefore] = [globalThis.fetch, console.error];
  const stop = subscribeQuestion(() => { if (getQuestion()) { said.push(getQuestion().title); answer(yes); } });
  globalThis.fetch = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }); };
  console.error = () => {};
  try {
    await restoreBackup({ format: 'bindarr-backup', data: { collection: [1], card_cache: [2] } }, 'mine.json', { t, showToast: (text) => said.push(text), done: () => { done++; } });
  } finally {
    stop();
    globalThis.fetch = fetchBefore;
    console.error = logBefore;
  }
  return { said, sent, done };
}

test('it replaces what is there only once that was said yes to', async () => {
  const no = await restore(false, 200, {});
  assert.deepEqual([no.said, no.sent, no.done], [['settings.askRestore {"file":"mine.json"}'], [], 0]);
  const yes = await restore(true, 200, { cards: 3, locations: 1, decks: 0, wishlisted: 2 });
  assert.deepEqual(yes.sent, [['/api/backup/restore', { backup: { format: 'bindarr-backup', data: { collection: [1] } } }]], 'a member sends what is their own');
  assert.equal(yes.done, 1);
  assert.match(yes.said.at(-1), /^settings\.restoreOk .*"cards":3.*settings\.restoreWishlisted \{"count":2\}$/);
});

test('a refusal says why, and nothing is read again', async () => {
  const { said, done } = await restore(true, 400, { error: 'This backup is from a newer Bindarr.' });
  assert.match(said.at(-1), /^settings\.restoreFailed .*This backup is from a newer Bindarr\./);
  assert.equal(done, 0);
});
