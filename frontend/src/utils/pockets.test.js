import test from 'node:test';
import assert from 'node:assert/strict';
import { keepsPockets, pocketFor, fileAsShown } from './pockets.js';
import { ApiError } from './request.js';

const binder = { id: 1, type: 'Binder', sort_order: 'custom' };
const rec = { location_id: 1, compartment_id: 7, position: 3000 };

test('only a binder in Custom order keeps pockets', () => {
  assert.ok(keepsPockets(binder));
  assert.ok(keepsPockets({ type: 'Toploader Binder', sort_order: 'custom' }));
  assert.ok(!keepsPockets({ type: 'Box', sort_order: 'custom' }));
  assert.ok(!keepsPockets({ type: 'Binder', sort_order: 'name-asc' }));
  assert.ok(!keepsPockets(undefined));
});

test('a card goes to the first empty pocket, or onto its stack', () => {
  const page = [{ entry_id: 1, card_id: 'a', position: 1000 }, { entry_id: 2, card_id: 'b', position: 3000 }];
  assert.equal(pocketFor({ entry_id: 9, card_id: 'z' }, page), 2);
  assert.equal(pocketFor({ entry_id: 9, card_id: 'b' }, page), 2, 'no stacking: a duplicate takes its own pocket');
  assert.equal(pocketFor({ entry_id: 9, card_id: 'b' }, page, true), 3);
});

const sender = (refuse) => {
  const sent = [];
  const send = async (url, method, body) => {
    sent.push([method, url, body]);
    if (refuse && url.endsWith('/place')) throw refuse;
    return { data: { ok: method } };
  };
  return { sent, send };
};

test('filing a binder card names the pocket shown', async () => {
  const { sent, send } = sender();
  await fileAsShown(5, rec, binder, { send });
  assert.deepEqual(sent, [['POST', '/api/collection/5/place', { compartment_id: 7, slot: 3 }]]);
});

test('other containers are filed as before, and a taken pocket falls back to that', async () => {
  const put = ['PUT', '/api/collection/5', { location_id: 1, compartment_id: 7, position: 3000 }];
  const box = sender();
  await fileAsShown(5, rec, { type: 'Box', sort_order: 'custom' }, { send: box.send });
  assert.deepEqual(box.sent, [put]);

  const taken = sender(new ApiError(409, { error: 'That pocket already holds a card' }));
  assert.deepEqual(await fileAsShown(5, rec, binder, { send: taken.send }), { ok: 'PUT' });
  assert.deepEqual(taken.sent[1], put);

  const broken = sender(new ApiError(500, {}));
  await assert.rejects(fileAsShown(5, rec, binder, { send: broken.send }), ApiError);
  assert.equal(broken.sent.length, 1);
});
