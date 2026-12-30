<div align="center">

<img src="frontend/public/logo.svg" width="120" height="120" alt="" />

# Bindarr

**Self-hosted trading card collection manager.**

Scan cards with your phone, track prices, know which binder pocket each card is in, and build decks from what you own.

[![CI](https://img.shields.io/github/actions/workflow/status/thenotoriousJeremy/bindarr/test.yml?branch=main&label=CI&logo=github)](https://github.com/thenotoriousJeremy/bindarr/actions/workflows/test.yml)
[![Docker image](https://img.shields.io/badge/ghcr.io-bindarr-2496ED?logo=docker&logoColor=white)](https://github.com/thenotoriousJeremy/bindarr/pkgs/container/bindarr)
[![License: MIT](https://img.shields.io/github/license/thenotoriousJeremy/bindarr?color=blue)](LICENSE)

[bindarr.dev](https://bindarr.dev/) · [Live demo](https://bindarr.dev/demo/) · [Install](docs/install.md) · [Docs](#documentation) · [Report a bug](https://github.com/thenotoriousJeremy/bindarr/issues/new)

</div>

---

![Bindarr, a self-hosted collection manager for trading cards. Three phones in front of a binder: a Lorcana collection's value over a year, a binder page with cards from nine games, and the camera scanning a Charizard](docs/images/hero.jpg)

The [demo](https://bindarr.dev/demo/) runs the real app on sample data. Edits aren't saved and scanning is off.

## Games

Pokémon, Magic: The Gathering, Disney Lorcana, Riftbound, Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited, the Gundam Card Game, Marvel Champions and Cyberpunk TCG.

For anything else (a discontinued game, promos or an old set no database has), turn on [**Custom cards**](docs/using-bindarr.md#custom-cards) and add the cards yourself.

## Features

- **Camera scanning**: identifies a card from a photo of its artwork, for every game but Marvel Champions.
- **Storage**: binders by page and pocket, boxes by row and divider. Drag cards into place, or print your own artwork as pocket inserts.
- **Prices and value**: market prices, value trends, set completion, graded slab values, and alerts through Discord, ntfy, Apprise or a webhook.
- **Decks**: build from what you own, check the format's rules, and find every card when you take the deck out.
- **Lists**: a wishlist and any number of lists, with your max price, the current price and what the rest would cost.
- **Whole packs**: in a game without boosters, such as Marvel Champions, tick the packs you have and all their cards go in.
- **Sealed product**: track boxes and packs one by one, and link the cards you pull to them.
- **Trades and gifts** between accounts on the same server.
- **A feed of your friends' cards**: see the cards your friends add, browse their collections and offer trades, on your server or theirs, with no service in between.
- **Cards in 11 languages**, and the app in 11 languages.
- **Multi-user**, with OpenID Connect single sign-on and public share links.
- **Imports and exports**: ManaBox, Moxfield, Archidekt, TCGplayer and Dragon Shield imports; CSV, JSON, full account backups, and a read-only API.
- **Android and iOS apps**, which can also run on their own with no server.

## Quick start

```yaml
# docker-compose.yml
services:
  bindarr:
    image: ghcr.io/thenotoriousjeremy/bindarr:latest
    container_name: bindarr
    restart: unless-stopped
    ports:
      - "3001:3001"   # HTTP, for a reverse proxy
      - "3443:3443"   # HTTPS, needed to scan from a phone without a proxy
    volumes:
      - bindarr-data:/app/database

volumes:
  bindarr-data:
```

```bash
docker compose up -d
docker logs bindarr 2>&1 | grep SETUP   # the one-time setup code
```

Open `http://localhost:3001`, enter the setup code, and create the admin account. To update, run `docker compose pull && docker compose up -d`.

To scan cards, download the scanner and a catalog for each game under **Admin → Scan catalogs**.

Other ways to run it (prebuilt server binary, mobile apps, building from source) are in [docs/install.md](docs/install.md).

## Mobile apps

- **Android**: install the APK from the [latest release](https://github.com/thenotoriousJeremy/bindarr/releases/latest), or become a tester on Google Play.
- **iOS**: [join the test on TestFlight](https://testflight.apple.com/join/Jeb9vU7Q).

### Android testers wanted

Google Play needs 12 people to test Bindarr for 14 days before it can be released there. To join:

1. Email [testers@bindarr.dev](mailto:testers@bindarr.dev?subject=Android%20tester) with the address of the Google account you use on your phone.
2. When you get a reply, [join the test](https://play.google.com/apps/testing/com.bindarr.app) with that account and install the app from Google Play.
3. Stay in the test for at least 14 days.

[More about the apps](docs/install.md#mobile-apps).

## Documentation

| Page | Covers |
| --- | --- |
| [Install](docs/install.md) | Docker, ports and HTTPS, the server binary, the mobile apps |
| [Configuration](docs/configuration.md) | Environment variables, reverse proxies, single sign-on |
| [Scanning](docs/scanning.md) | Models, catalogs, accuracy |
| [Card data and prices](docs/card-data.md) | Where cards and prices come from, graded values, the TCGCSV mirror |
| [Using Bindarr](docs/using-bindarr.md) | Imports, decks, binders, sealed product, the API |
| [Friends](docs/friends.md) | Adding friends, what gets posted, shared binders and boxes, trades, friends on other servers |
| [Backups](docs/backups.md) | Automatic backups, restoring, resetting a password |
| [Delete your account or data](docs/delete-account.md) | Deleting an account, and what stays in backups and with friends |
| [MOBILE.md](MOBILE.md) | The mobile apps and running without a server |
| [PROJECT.md](PROJECT.md) | Architecture and code layout |
| [PRIVACY.md](PRIVACY.md) | Every service Bindarr contacts, and what it sends |
| [TERMS.md](TERMS.md) | The terms for using the apps, the server, the website and the demo |

## Contributing

```bash
npm run install:all   # Node 22.12+ (24 recommended, see .nvmrc)
npm run dev           # frontend https://localhost:5173, backend http://localhost:3001
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Translations need no code: see [docs/TRANSLATING.md](docs/TRANSLATING.md).

## License

[MIT](LICENSE). The scan models are AGPL-3.0 and are downloaded separately.

Bindarr was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.
