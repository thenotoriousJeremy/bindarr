# Marvel Champions fixtures

Offline inputs for `test/champions.test.js`, `test/packs.test.js` and
`test/e2e/champions.test.js`. Nothing here is card art: the tests never fetch a picture.

- `cards.json`: 45 rows of `GET https://marvelcdb.com/api/public/cards/?encounter=1`
  (2026-12-27), with only the fields `marvelcdbApi.js` reads. The rules texts are made up,
  in the site's markup; the printed ones are not here. Chosen for what the provider has to
  get right:
  - a hero and the other side of the card (`01001a`, `01001b`), and one where MarvelCDB
    hides both sides (`31002a`, `31002b`)
  - four different cards that share a number (`01043a` to `01043d`)
  - three stages of a villain (`01094` to `01096`), a villain with a side for each form
    (`02001a`, `02001b`), and one with three (`45184a` to `45184c`)
  - main schemes, with pictures on the plain row (`01097`) and on the sides (`02004a`)
  - a card printed again in a later product, without a picture (`03012`, first `01066`)
  - two sides with numbers of their own (`45104a` with `45104b`, `45105a` with `45105b`)
  - a card entered twice (`04098`, and `10098` by mistake)
- `packs.json`: the six products those rows are of, from `GET /api/public/packs/`.
