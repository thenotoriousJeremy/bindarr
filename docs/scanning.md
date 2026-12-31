# Scanning

Bindarr recognizes cards by their artwork. It doesn't read text. To scan, you need to download two things first.

## 1. The scanner

Two small neural networks (about 10 MB) find the card in the picture and turn its art into a fingerprint. They're licensed under AGPL-3.0 (Bindarr is MIT), so they aren't included. Download them under **Admin → Scan catalogs**, or run:

```bash
docker exec bindarr node scripts/fetch-models.mjs
```

Outside Docker, run `node scripts/fetch-models.mjs` in `backend/`, then restart.

## 2. A catalog for each game

A catalog has the fingerprint of every card in a game. You can use either kind, or both:

- **Bindarr's catalogs**, in the same place. There's one download per game: about 33 MB for Magic, 8 MB for Pokémon, less for the others. New cards are added every week, and Bindarr checks for them once a day. They're built by this repository's CI and published as the [`scan-catalogs` release](https://github.com/thenotoriousJeremy/bindarr/releases/tag/scan-catalogs). The Pokémon ones use TCGdex's card ids, so they only work when your Pokémon cards come from TCGdex.
- **Build your own**, per game and language. Bindarr downloads the picture of every card, which takes hours for a whole game. You can stop and resume at any time. If a card is in both kinds, yours is used. For Pokémon cards in Chinese, build the catalog of that language: without it a scan can only answer with the English card.
- **Custom cards** only have a catalog you build. It's made from the pictures on your server (an uploaded picture first, else a picture saved with the card), so nothing is downloaded and it takes minutes. A flat scan or a photo of the card on a plain table both work. One catalog holds the cards of every language. Build it again after adding cards or pictures. A phone without a server can't scan them.

## Scanning cards

Open the scanner from **+ Add → Scan with camera** or the camera in the search box. It needs HTTPS ([why](install.md#ports-and-https)). Lay down one card at a time. Bindarr outlines the card it sees, and the label on the picture tells you what to do: move closer, hold still, or put down the next card. Every card you scan is listed next to the camera until you choose **Done**, even if you leave the page.

**Camera** has these settings:

- **Camera**, **Zoom** and **Brightness**, if your camera supports them. Each lens of a phone counts as its own camera. If the wrong one opens, pick another here or with **Switch camera**.
- **Matching**: **Thorough** sends a larger picture and waits a little longer for the card to lie still. **Fast** is quicker.
- **Sets**: pick the sets you're scanning for faster and better matches.
- **Card language**: the language your cards are printed in.
- **Timer**, with **Auto-add** on: up to 5 seconds, in quarter-second steps, between the card lying still and the scan. The seconds count down on the picture while a tone rises, and a click tells you the card is scanned. Take the card away to cancel. **Countdown sound** turns the tone off, not the click.
- **Troubleshooting**: how much of the picture a card has to fill, how long it has to lie still, and details of the last scan.

Bindarr scans the game you're in. If a card looks like it's from another game you collect, Bindarr says which and offers to switch. That only works for games with a catalog.

If a card isn't in the catalog, Bindarr says so and shows the closest matches. How complete a catalog can be depends on the card data for that language. The Scan catalogs page compares the two.

How it works and how accurate it is: [PROJECT.md](../PROJECT.md#image-identification-pipeline). Scanning on a phone without a server: [MOBILE.md](../MOBILE.md#scanning-on-the-phone).
