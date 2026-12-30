// The word filter for what friends show each other (friends/words.js), and where it applies.
// Run: `node test/friendswords.test.js`
const assert = require('assert');
const { masked, offends } = require('../src/friends/words');
const { cardOfCopy, cardOfFriend, cleanBox, cleanName, cleanNote } = require('../src/friends/cards');

for (const fine of [
  'Dick', 'Moby Dick', 'Dickson', 'Van Dyke', 'Analise', 'Scunthorpe', 'Essex', 'Hancock', 'Peacock', 'Titania', 'Raccoon',
  'Magna cum laude', 'Cockatrice', 'Assassin', 'Nigeria', 'Montenegro', 'Trading for a holo', 'Émile', 'Zoë', 'Анна', '田中さん', '지우', '小明', 'Computer', 'Constanza',
  'Álbum Negro', 'Del Negro', 'Kike', 'Cono de helado', 'Booby Trap', 'Kung Fu', 'Chi-Fu - Imperial Advisor', 'Silvanus', 'Rappelling Scouts', 'Bestial Fury', 'Syndicate Trafficker', 'Sex Appeal', 'en retard', 'Fukuoka', 'Shiitake', 'Mishit', 'Shital', 'Dikshit', 'Penistone', 'сукно', 'barrage',
  'Дорогие карты', 'Тщательно отобранные', 'ослаблять', 'употреблять', 'колебания цен', 'колебаться', 'психует', 'хохолок', 'ребята', 'хуже', 'Хуан',
  '妈妈的卡册', '我妈的卡', '媽媽的收藏', '시발점',
]) assert.ok(!offends(fine), `${fine} is fine`);

for (const bad of ['fuck', 'sh1t', 'FUCK you', 'faggot', 'Hurensohn', 'Enculé', 'hijo de puta', 'маленький хуй', 'нахуй', 'ебаный', 'блядь', 'coño', 'nègre', '他妈的', 'fuсk', 'Neger', 'сука', 'きちがい', '지랄', '幹你娘', '死ね', '씨발놈', '大傻逼']) {
  assert.ok(offends(bad), `${bad} is not`);
  assert.ok(masked(bad).includes('*'));
}
assert.strictEqual(masked('Enculé!'), '******!');
assert.strictEqual(masked('a Hurensohn here'), 'a ********* here');

// Whatever a friend's Bindarr sends is read through these.
assert.ok(cleanName('fuck').startsWith('*'));
assert.ok(!cleanNote('you fuck').includes('fuck'));
assert.ok(!cleanBox({ name: 'fuck box', type: 'Binder', pages: [{ i: 0, capacity: 9, label: 'fuck' }] }).name.includes('fuck'));

// A card its owner made up is typed text, going out and coming in. Any other card is not.
const made = { card_id: 'custom-1', game: 'custom', name: 'fuck', set_name: 'fuck set', quantity: 1 };
assert.ok(!JSON.stringify(cardOfCopy(made)).includes('fuck'));
assert.ok(!JSON.stringify(cardOfFriend({ id: 'custom-1', game: 'custom', name: 'fuck' })).includes('fuck'));
assert.strictEqual(cardOfFriend({ id: 'x', game: 'mtg', name: 'Puta' }).name, 'Puta', 'a real card keeps its name');
// Or a made-up one could call itself nothing at all, and say what it likes.
assert.ok(!JSON.stringify(cardOfFriend({ id: 'x', name: 'fuck' })).includes('fuck'), 'a card of no game');

console.log('friendswords: ok');
