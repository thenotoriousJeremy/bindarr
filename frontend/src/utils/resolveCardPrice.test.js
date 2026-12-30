import test from 'node:test';
import assert from 'node:assert/strict';
import { marketPrice, resolveCardPrice } from './resolveCardPrice.js';
import { notListed, priceSource } from './marketplaceLinks.js';

test('the market price leaves out what the owner says a copy is worth', () => {
  const found = { price_trend: 2, price_normal: 2, price_holofoil: 9 };
  assert.equal(marketPrice(found, 'Holofoil'), 9);
  assert.equal(marketPrice(found, 'Reverse Holofoil'), 2, 'the headline price where the finish has none');
  assert.equal(marketPrice({ ...found, market_value: 50 }, 'Holofoil'), 9);
  assert.equal(marketPrice(null, 'Normal'), 0);

  // A copy as the server sends it: price_trend is its worth, market_price the market's.
  const copy = { printing: 'Holofoil', price_trend: 50, market_value: 50, market_price: 9, price_normal: 2 };
  assert.equal(resolveCardPrice(copy, 'Holofoil'), 50);
  assert.equal(marketPrice(copy, 'Holofoil'), 9);
  assert.equal(marketPrice(copy, 'Normal'), 2, 'another finish has its own price');
  assert.equal(marketPrice(copy, 'Reverse Holofoil'), 9, 'and never the owner\'s value');
  assert.equal(marketPrice({ ...copy, market_price: 0 }, 'Holofoil'), 0, 'no price is no price');
});

test('a card neither marketplace has says so, but not one of a game sold on neither', () => {
  const card = { id: 'x', name: 'Pikachu', game: 'pokemon', set_name: 'Base', language: 'German' };
  assert.equal(notListed(card), true);
  assert.equal(notListed({ ...card, tcgplayer_product_id: 5 }), false);
  assert.equal(notListed({ ...card, game: 'custom' }), false);
});

test('a price borrowed from the English card is said to be one', () => {
  const card = { name: 'Pikachu', game: 'pokemon', language: 'German', price_trend: 3 };
  assert.deepEqual(priceSource({ ...card, price_source: 'tcgcsv-en' }), { name: 'TCGplayer', currency: 'USD', english: true });
  assert.equal(priceSource({ ...card, price_source: 'tcgcsv' }), null, 'in dollars, the plain label is enough');
  assert.equal(priceSource({ ...card, price_source: 'tcgdex', price_currency: 'EUR' }).english, undefined);
});

test('a WhatTrack price says whether the finish shown comes from sales or is an estimate', () => {
  const card = { price_trend: 9, price_holofoil: 9, price_normal: 2, price_currency: 'GBP' };
  const estimate = (source, printing) => priceSource({ ...card, price_source: source, printing }).estimate;
  assert.equal(estimate('whattrack', 'Normal'), false);
  assert.equal(estimate('whattrack-estimate:normal', 'Normal'), true);
  assert.equal(estimate('whattrack-estimate:normal', 'Holofoil'), false);
  assert.equal(estimate('whattrack-estimate:normal', 'Reverse Holofoil'), false, 'no price of its own: the holofoil one is shown');
  assert.equal(estimate('whattrack-estimate:holofoil', undefined), true);
  assert.equal(priceSource({ ...card, price_source: 'whattrack' }).currency, 'GBP');
});
