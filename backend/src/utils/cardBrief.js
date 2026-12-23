// A Pokémon card that was cached from its set's list and whose details have not been asked
// for yet: a name, a number and maybe a picture. It has no kind, and its row says Common for
// a rarity that is not known (utils/cardCache.js). What an answer says about such a card;
// null for any other.
const briefFields = (card) => (card.game === 'pokemon' && !card.supertype
  ? { incomplete: true, rarity: card.rarity === 'Common' ? null : card.rarity }
  : null);

module.exports = { briefFields };
