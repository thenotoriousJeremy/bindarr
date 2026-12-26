import test from 'node:test';
import assert from 'node:assert/strict';
import { ebaySearchUrl, shopLinks } from './marketplaceLinks.js';

const jinx = { id: 'riftbound-1', game: 'riftbound', name: 'Jinx, Loose Cannon', number: '202', set_name: 'Origins' };

test('an eBay search names the game, the card and its number, and stops at the max price', () => {
  const url = new URL(ebaySearchUrl(jinx, { max: 12.5 }));
  assert.equal(url.host, 'www.ebay.com');
  assert.equal(url.searchParams.get('_nkw'), 'Riftbound Jinx, Loose Cannon 202');
  assert.equal(url.searchParams.get('_udhi'), '12.50');
  for (const max of [null, undefined, 0]) assert.equal(new URL(ebaySearchUrl(jinx, { max })).searchParams.has('_udhi'), false);
  assert.equal(ebaySearchUrl({ game: 'mtg' }), null);
});

test('a custom card is looked for by its name and set', () => {
  assert.equal(new URL(ebaySearchUrl({ game: 'custom', name: 'Jean-Luc Picard & Q', set_name: 'Premiere' })).searchParams.get('_nkw'), 'Jean-Luc Picard & Q Premiere');
});

test('the shops: a product page where there is one, and a search says it is one', () => {
  const listed = shopLinks({ ...jinx, tcgplayer_product_id: 5, cardmarket_url: 'https://www.cardmarket.com/x?idProduct=9' });
  assert.deepEqual(listed.map(l => l.key), ['shop', 'market', 'ebay']);
  assert.equal(listed[0].url, 'https://www.tcgplayer.com/product/5');
  assert.deepEqual(listed.map(l => !!l.search), [false, false, true]);
  const searched = shopLinks({ game: 'pokemon', name: 'Pikachu' });
  assert.deepEqual(searched.map(l => [l.key, l.label]), [['shop', 'inspector.searchTcgplayer'], ['ebay', 'shop.ebay']]);
  assert.deepEqual(shopLinks(jinx).map(l => l.key), ['ebay'], 'no TCGplayer search where its name there is unknown');
});
