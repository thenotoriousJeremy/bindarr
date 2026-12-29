# Privacy Policy

**Effective date:** December 26, 2026

Bindarr is a **self-hosted** application. You run your own Bindarr server and
your own database, or, in the phone app's device mode, keep everything on the
phone. The developer of Bindarr does **not** operate a hosted service, does
**not** receive your data, and has **no access** to any information you enter
into or generate with the app.

## What data the app handles

All data lives on the server **you** run, or on your phone in device mode. This
may include:

- Your account login (username and a securely hashed password).
- Your card collection: card identities, quantities, conditions, purchase
  info, market values, and binder/box slot locations.
- Photos you take with your device camera to identify cards.
- Data you export (CSV or database files).
- If Friends is on: the name and picture you chose for it, who your friends
  are, and what you and they posted.

In device mode, your phone's own backup (Google's on Android, iCloud on iOS)
copies the app's database to your account there, if you have it turned on in the
system settings. The downloaded scan data is left out. Google's or Apple's
privacy policy covers that copy.

None of this is transmitted to the developer or to any third-party analytics,
advertising, or tracking service. Bindarr contains no analytics SDKs, no ad
networks, and no telemetry.

## Fonts

The app's fonts are served by your own Bindarr server (or bundled in the phone
app), along with the rest of the interface. Opening the app makes no request to
Google Fonts or any other third-party font service.

## Camera

The app uses your device camera solely to capture card images for
identification. With a server, the image (or the card cropped out of it) is sent
to your own Bindarr server, which identifies it. In device mode it is identified
on the phone itself. Either way it is not sent to the developer or to any card
provider.

## Outside services

To find cards, prices and images, Bindarr talks to the public services below.
With a server, the requests come from **your server**; in device mode they come
from **the phone**. None of them receives your username, password or account
details. Each is governed by its own privacy policy.

### Card data and prices

| Service | Address | Used for | What it receives |
| --- | --- | --- | --- |
| TCGdex | `api.tcgdex.net` | Pokémon cards and sets (the default Pokémon source) | Search terms, set and card ids, the language; price refreshes for the non-English Pokémon cards you own |
| Pokémon TCG API | `api.pokemontcg.io` | The older Pokémon source, when selected or when an API key is set | Search terms, set and card ids, price refreshes for the cards you own, and the API key (the server's, or the one you entered in Settings) |
| pokemontcgapi.com | `api.pokemontcgapi.com` | An optional Pokémon source an admin can select | Search terms, card ids, and the server's API key |
| Scryfall | `api.scryfall.com`, `data.scryfall.io` | Magic cards, sets and prices; its bulk card file when an admin builds a whole English Magic scan catalog | Search terms; for the daily price refresh, the set and number (or name) of each Magic card you own or have in a deck |
| Lorcast | `api.lorcast.com` | Disney Lorcana cards, sets and prices | Search terms, set and card ids; price refreshes for the Lorcana cards you own |
| RiftCodex | `api.riftcodex.com` | The Riftbound card list, downloaded whole on first use and refreshed weekly | Nothing beyond the request |
| MarvelCDB | `marvelcdb.com` | The Marvel Champions card list, downloaded whole on first use, then checked for changes once a day (in device mode, downloaded again once a week) | Nothing beyond the request |
| MTGJSON | `mtgjson.com` | Preconstructed Magic decks and Secret Lair drops, when you browse or import them | Which deck |
| TCGplayer prices, through the project's TCGCSV mirror | `raw.githubusercontent.com` (GitHub) | Daily price files, so installs never contact TCGCSV themselves; the card lists of the games served from TCGplayer's catalog (Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited, Gundam and Cyberpunk TCG) once one is switched on, and of the Pokémon cards TCGdex lacks | Which price files are downloaded follows the sets your collection and lists hold (and sealed products, if enabled); no card list. `TCGCSV_BASE_URL` can point it elsewhere |

Price refreshes name the cards you own, by id or by set and number; quantities,
conditions, prices paid and storage locations never go with them.

### Other services

| Service | Address | Used for | What it receives |
| --- | --- | --- | --- |
| European Central Bank | `www.ecb.europa.eu` | Exchange rates, for showing prices in another currency; at most once a day | Nothing beyond the request (a public file) |
| GitHub | `api.github.com` | The "Check for updates" button in Help, answered from a six-hour cache | Nothing beyond the request |
| Hugging Face | `huggingface.co` | The card-scanning models and published catalogs, only when an admin (or, in device mode, you) downloads them | Nothing beyond the request |
| GitHub releases | `github.com` and its download servers | Bindarr's own scan catalogs, when an admin (or, in device mode, you) downloads one, then a daily check for the week's new cards in those installed; and, on an install using TCGdex, the small list of Pokémon sets TCGdex lacks, at most daily. `CATALOG_RELEASE_URL` points it elsewhere, or `off` | Nothing beyond the request |
| PSA | `api.psacard.com` | Looking up a graded slab's certificate, if you entered a PSA key | The certificate number and your key |
| PokemonPriceTracker | `www.pokemonpricetracker.com` | Prices for graded cards, on request, if you entered an API key | The card (its TCGplayer id, or its name), the grade, and your key |
| PokeInvest | `www.pokeinvest.io` | Sold prices for a copy, on request, if you entered a PokeInvest key and chose it | The card's TCGplayer product id and your key |

### Services you set up

- **Notification channels** (Discord, ntfy, Apprise, or any webhook URL a user
  enters) receive the notifications themselves: card names and prices for price
  alerts, and server events such as a failed backup for admins.
- **A single sign-on provider** (OpenID Connect), if an admin configures one,
  takes part in the sign-in itself: it receives your server's client id and
  secret and the sign-in request, and sends back the identity it holds for you.

### Friends

On a server with more than one account, the feed is on for everyone unless an
admin or the person turned it off. Other users can then see your name and
picture and add you as a friend, and friends see the cards you add from then on. Alone on a
server, or on a phone, it's off until you turn it on. Your server (or your phone) then exchanges
posts with your friends' Bindarrs directly. Nothing passes through the
developer or any central service.

- **What friends receive:** the name you chose, your profile picture if you add
  one (without the place and time a photo carries), your server's address if it has
  one, and whether you hold posts for others; for each post, when it was and
  whether you added, opened or were given the cards; for each card its game,
  name, set, number, rarity, picture address, finish, language and grade, and how
  many there are; and your reactions to their posts, with when you reacted.
- **Only if you share it or open it to friends:** a binder or box you share, with its
  name, your note, and where in it each card is; and your collection, the cards
  you marked for trade, your storage or your wishlist, for as long as you let
  friends see them. These also show a card's condition and whether it is for
  trade.
- **Trade offers** go to that one friend: the cards on both sides, your notes,
  your answers, and that you marked the cards as swapped.
- **What they never receive:** what you paid, a card's value, its notes,
  tags and certificate number, and your totals.
- **If you follow Jeremy,** Bindarr's developer, your server reads a public file on
  GitHub every few hours. GitHub sees the server's IP address, as with any
  download. The request doesn't say who follows, and nothing of yours is sent.
- **On the way** posts are encrypted, so that only that friend's Bindarr can read
  them. Their server sees the IP address yours connects from.
- **A friend you both have** can hold posts for two friends who can't reach each
  other, if they turned that on. They can't read the posts, but see who they are
  from and for.
- **Once delivered**, a post is in your friend's database, on a server they or
  someone else runs. Bindarr deletes it there after 90 days, and sooner if you
  take it back or remove the friend. That happens the next time the two are in
  contact, and you rely on their server to do it.
- **Trades** are kept on both sides until each of you clears them, or one of you
  removes the other. Cleared ones are deleted 90 days after they last changed,
  once neither side has anything left to do.

### In your browser

- Card images, set symbols and logos load straight from the providers' image
  servers (`images.pokemontcg.io`, `images.scrydex.com`, `assets.tcgdex.net`,
  `cards.scryfall.io`, `svgs.scryfall.io`, `cards.lorcast.io`,
  `media.rarebit.app`, `cmsassets.rgpub.io`, `tcgplayer-cdn.tcgplayer.com`),
  which see your IP address as with any image on the web.
- Marketplace links (TCGplayer, Cardmarket) are only followed when you click them.

## Data sharing

The developer shares nothing, because the developer receives nothing. Any
sharing of your data is entirely under your control on your own server: public
share links, and what [Friends](#friends) sends to the people you add.

## Data retention and deletion

You control retention. Because you host the data, you can delete your account,
your records, or the entire database at any time directly on your server (or by
removing the app's data on your phone).

## Children's privacy

Bindarr is not directed at children and collects no personal data on behalf of
the developer.

## Security

Passwords are stored hashed. Because you host Bindarr yourself, securing your
server, network, and backups is your responsibility. To report a security
problem in Bindarr itself, see [SECURITY.md](SECURITY.md).

## Changes

This policy may be updated. Changes are published in this file in the project
repository, and the effective date above is revised accordingly.

## Contact

Questions or issues: <https://github.com/thenotoriousJeremy/bindarr/issues>
