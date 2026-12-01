import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PERCENT_BOXES, boxesChanged, percentBoxes, percentOff, shareFromPercentOff, sharesFromBoxes, valuationSettings,
} from './valuation.js';

test('a profile from before the valuation settings reads as their defaults', () => {
  const { byCondition, factors, defaultPricePaid } = valuationSettings({ id: 1 });
  assert.equal(byCondition, true);
  assert.equal(defaultPricePaid, true);
  assert.equal(factors['Lightly Played'], 0.85);
  assert.equal(valuationSettings(null).byCondition, true);
  const saved = valuationSettings({ value_by_condition: false, default_price_paid: false, condition_factors: { 'Damaged': 0.25 } });
  assert.deepEqual([saved.byCondition, saved.defaultPricePaid, saved.factors.Damaged, saved.factors['Heavily Played']], [false, false, 0.25, 0.6]);
  assert.equal(valuationSettings({ value_by_condition: 0 }).byCondition, false, 'an older 0/1 profile reads the same');
});

test('shares show as percent off Near Mint, and back', () => {
  assert.deepEqual(DEFAULT_PERCENT_BOXES, { 'Lightly Played': '15', 'Moderately Played': '25', 'Heavily Played': '40', 'Damaged': '60' });
  assert.equal(percentOff(0.875), 12.5);
  assert.equal(shareFromPercentOff('15'), 0.85);
  assert.equal(shareFromPercentOff('12.5'), 0.875);
  assert.equal(shareFromPercentOff('0'), 1);
  assert.equal(shareFromPercentOff('100'), 0);
  for (const bad of ['', '-5', '101', 'lots', null]) assert.equal(shareFromPercentOff(bad), null, `${bad} is not a percent`);
});

test('the boxes are saved as shares only when every one is a percent', () => {
  assert.deepEqual(sharesFromBoxes({ ...DEFAULT_PERCENT_BOXES, Damaged: '50' }),
    { 'Lightly Played': 0.85, 'Moderately Played': 0.75, 'Heavily Played': 0.6, 'Damaged': 0.5 });
  assert.equal(sharesFromBoxes({ ...DEFAULT_PERCENT_BOXES, Damaged: '' }), null);
  const factors = valuationSettings({}).factors;
  assert.equal(boxesChanged(percentBoxes(factors), factors), false);
  assert.equal(boxesChanged({ ...percentBoxes(factors), 'Moderately Played': '30' }, factors), true);
});
