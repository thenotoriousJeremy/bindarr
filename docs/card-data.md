# Card data and prices

- [Where cards come from](#where-cards-come-from)
- [Pokémon](#pokémon)
- [Riftbound](#riftbound)
- [Marvel Champions](#marvel-champions)
- [Prices](#prices)
- [The TCGCSV mirror](#the-tcgcsv-mirror)

## Where cards come from

| Game | Cards | Prices |
| --- | --- | --- |
| Pokémon | [TCGdex](https://tcgdex.dev) (default), or pokemontcgapi.com | TCGplayer via TCGCSV; Cardmarket or TCGplayer on pokemontcgapi.com |
| Magic: The Gathering | [Scryfall](https://scryfall.com) | Scryfall (TCGplayer USD, or Cardmarket EUR) |
| Disney Lorcana | [Lorcast](https://lorcast.com) | Lorcast |
| Riftbound | [RiftCodex](https://riftcodex.com) | TCGplayer via TCGCSV |
| Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited, Gundam, Cyberpunk TCG | TCGplayer's catalog via TCGCSV | TCGplayer via TCGCSV |
| Marvel Champions | [MarvelCDB](https://marvelcdb.com) | None |
| Custom cards | [Typed in by you](using-bindarr.md#custom-cards) | None |

Card details are cached in the database. Riftbound, Marvel Champions and the TCGplayer-catalog games download nothing until someone on the server uses them. [PRIVACY.md](../PRIVACY.md) lists exactly what each service receives.

## Pokémon

Choose the provider under **Admin → Server settings**.

| Provider | Languages | Key |
| --- | --- | --- |
| TCGdex (default) | All | None |
| pokemontcgapi.com | English, Japanese, Simplified Chinese; other languages use TCGdex | `POKEMONTCGAPI_KEY` (required) |
| pokemontcg.io | English; other languages use TCGdex | Shuts down **1 March 2027**. Offered only to installs already on it, until then. |

Cards TCGdex doesn't have (about 6,000 English cards such as World Championship decks, Prize Pack and League promos, and most Japanese sets) come from TCGplayer's catalog instead, with TCGplayer prices.

Where both have a set under different names, Bindarr lists TCGplayer's, which has the pictures and prices. Spanish, Portuguese, French, Italian and German cards without a picture show the English card's, and the card says so.

### When pokemontcg.io closes

From 1 March 2027 (00:00 UTC) Bindarr never asks pokemontcg.io anything. An install still set to it switches to TCGdex when the date passes or when it next starts, and tells its admins (in a notification and under **Admin**). Nothing is renumbered.

Cards that still have pokemontcg.io ids:

| What | After the date |
| --- | --- |
| Collection, decks, wishlists, trades, opening a card | Unchanged, from the cached card. Its details are no longer refreshed. |
| Prices | TCGCSV keeps pricing the ones it can match by set and number. The others keep their last price. |
| Pictures | TCGplayer's picture where TCGCSV can place the card. The others keep their old address, which may stop loading. |
| Set pages | Counted as owned. Set pickers can list a set twice, once per numbering. |
| Imports | Cards are matched by set and number on TCGdex. |
| Scanning | New scans file cards under TCGdex ids. |
| Restoring a backup file on another install | Old-numbered cards can't be looked up and are skipped. Migrate first. |

### Moving off pokemontcg.io

Cards collected while pokemontcg.io was the provider keep its ids (`sv1-1`), and nothing can look those up once it has shut down. While any remain, **Admin** shows a migration panel:

1. **Preview** matches each card to the new provider by set and number, checked against name and TCGplayer product. It changes nothing.
2. **Migrate** takes a backup, then moves collection, decks, price history and every other reference in one transaction, and switches the provider to TCGdex.
3. **Undo migration** reverses the last run.

Cards that can't be matched stay as they are. Running it again moves only what's left. Afterwards, rebuild or re-download the Pokémon scan catalog.

### pokemontcgapi.com

Set `POKEMONTCGAPI_KEY` in the server's environment, restart, then select it under **Admin → Server settings**. It covers Japanese and Simplified Chinese as their own release lines, not translations of Western sets.

The API charges credits, mostly for prices, so Bindarr fetches prices only when a card enters your collection and in the scheduled refresh of cards you own. Search results show no price until a card is added. Switching provider doesn't change existing cards' ids; rebuild the scan catalog to include the new provider's cards.

### UK prices from WhatTrack

Pokémon prices come from TCGplayer, in US dollars. For prices in pounds instead, get an API key from [WhatTrack](https://whattrack.io/api/), set `WHATTRACK_KEY` in the server's environment, restart, then set **Admin → Server settings → Pokémon price source** to WhatTrack.

- It covers English and Japanese cards you own, have in a deck or want, and some Korean and Chinese ones. A card gets a price only when its set, number and name all match. Every other card keeps its TCGplayer price.
- A card's price says **UK sales** or **estimate**. Prices are for ungraded cards.
- The free plan allows 100 requests a day. Prices update set by set, one request for every 50 cards in a set. When the limit is reached, the rest follow the next day. Cards you add get their price with the next update.
- Switching back to TCGplayer updates prices again. The price history starts over with each currency.

The key is server configuration, so the phone app without a server doesn't offer it.

## Riftbound

Card data comes from RiftCodex, a free community API. Art is loaded from Riot's own CDN; none is bundled. Sets TCGplayer sells that RiftCodex hasn't added yet (such as Radiance) come from TCGplayer's catalog. Their cards get the ids RiftCodex will use, so nothing changes in anyone's collection when RiftCodex catches up. Decks are checked against Riot's construction rules.

## Marvel Champions

Cards and pictures come from [MarvelCDB](https://marvelcdb.com), a free community database that needs no key. Bindarr ships none of them. The whole card list (about 700 KB) is downloaded when someone first uses the game, then checked for changes once a day. A phone without a server downloads it again once a week.

- Each product is a set here: the core set, and the hero, scenario and campaign packs. Bindarr knows how many copies of a card each one holds, so you can [add whole packs](using-bindarr.md#adding-cards).
- A card printed on both sides, such as a hero, is one card.
- There are no rarities, finishes or market prices, and no scan catalog. You can still enter what you paid and a custom value.
- Some of the newest cards have no picture until MarvelCDB has one. An admin can add one on the card.

## Prices

| Card | Priced from |
| --- | --- |
| Magic, any language | TCGplayer USD, or Cardmarket EUR when TCGplayer has no listing. **Admin → Server settings → Magic price source** reverses the order. |
| Pokémon, English or Japanese | TCGplayer USD |
| Pokémon, other languages | The English printing's TCGplayer price, labeled as such |
| Pokémon via pokemontcgapi.com | Cardmarket EUR, else TCGplayer USD |

Prices are stored in the currency they were quoted in. **Settings → Prices** can show them converted to your currency at the European Central Bank's daily rate, with the original on hover.

Owned and decked cards are re-priced automatically once their price is over three days old. **Admin → Server settings → Refresh prices** sets how often that runs: daily (default), every 3 days, weekly, every 30 days, or never. A card from a set you own nothing in has no price until one is fetched.

**Graded slabs and sold prices.** Each copy can have a custom value, which replaces the market price in totals, sorting and exports. For Pokémon, Bindarr can fill it in with what cards sold for. Add a key for one of two services under **Settings → API keys** and pick it under **Graded and sold prices**:

- [PokemonPriceTracker](https://www.pokemonpricetracker.com/api) (the default): **Get graded price** on a slab gives recent eBay sales at its grade.
- [PokeInvest](https://www.pokeinvest.io/data-api): **Get graded price** gives the median of a slab's recent sales at its grader and grade (PSA, BGS, CGC, SGC, TAG, half grades included). On an ungraded copy, **Get sold price** gives the median for its condition; a Near Mint copy with too few sales of its own takes the median of every ungraded sale, and a Damaged one has no price. It needs the card's TCGplayer product id.

Each click looks up one card with your own key, so you stay within the free tier (1,000 calls a month at PokeInvest). Nothing runs in the background. Prices are converted to the card's currency, and the open card shows which service a value came from.

## The TCGCSV mirror

TCGplayer data comes from [TCGCSV](https://tcgcsv.com), a free service run by one person. Its maintainer asked for one shared copy instead of every install syncing separately ([#102](https://github.com/thenotoriousJeremy/bindarr/issues/102)), so a daily job in this repository mirrors it to the `tcgcsv-mirror` branch:

```text
https://raw.githubusercontent.com/thenotoriousJeremy/bindarr/tcgcsv-mirror
```

Bindarr reads from the mirror by default and never contacts tcgcsv.com. It downloads a new dataset at most once a day, keeps the last complete one if a sync fails, and syncs only the categories your install uses. To use your own cache, set `TCGCSV_BASE_URL`. Please don't point it at tcgcsv.com.
