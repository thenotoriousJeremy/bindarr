// A deck's two boards (deck_cards.board, #200): 'main', the deck itself, and
// 'side', its sideboard. Which games have a sideboard, and how big, is the game
// registry's (shared/games.json deck.sideboard), read by the deck builder's rules;
// the server keeps whatever board a card is put in, as it keeps a deck over its
// size, because an unfinished deck is the normal state of one being built.
const BOARDS = ['main', 'side'];

// A request's board: absent is the main deck, which is what every client before
// boards meant; anything else must name a board, or this is null and the route
// answers 400.
function parseBoard(value) {
  if (value === undefined || value === null || value === '') return 'main';
  return BOARDS.includes(value) ? value : null;
}

// A board read from somewhere that is not a request (a backup file, a migration's
// journal): never refused, anything but the sideboard is the main deck.
const boardOf = (value) => (value === 'side' ? 'side' : 'main');

module.exports = { BOARDS, parseBoard, boardOf };
