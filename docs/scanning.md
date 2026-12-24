# Scanning

Bindarr identifies a card from its artwork alone: there's no text recognition and nothing to type. It needs two downloads, neither bundled with the app.

## 1. The models

Two small neural networks (about 10 MB) find the card in the frame and turn its art into a fingerprint. They're AGPL-3.0 (Bindarr is MIT), so you download them yourself: **People and server → Catalogs**, step 1, or

```bash
docker exec bindarr node scripts/fetch-models.mjs
```

(`node scripts/fetch-models.mjs` in `backend/` outside Docker, then restart.) Without them, scanning says so instead of guessing.

## 2. A catalog per game

A catalog holds the fingerprint of every card in a game.

- **Bindarr's catalogs** (People and server → Catalogs): one download per game, rebuilt weekly by this repository's CI and published as the [`scan-catalogs` release](https://github.com/thenotoriousJeremy/bindarr/releases/tag/scan-catalogs). Magic is about 33 MB, Pokémon about 8 MB, the others smaller. Afterwards Bindarr checks daily and downloads only new cards. The Pokémon catalogs use TCGdex's card ids, so they're offered only while TCGdex is your Pokémon provider.
- **Build your own** on the same page, per game and language. It downloads every card's image and fingerprints it, which takes hours for a whole game. You can stop and resume it. Your own catalog and a downloaded one are searched together, and yours wins.
- **Custom cards** have only a catalog you build, from the pictures on your server (an uploaded picture first, then the card's image). Nothing is downloaded, so it takes minutes. Build it again after adding cards or pictures.

## Scanning

Scan from **+ Add → Scan with the camera**, or with the camera in the search box, over HTTPS ([why](install.md#ports-and-https)). Lay one card down at a time. A green line is drawn around the card Bindarr sees, and the label over the picture says what it is waiting for: the card closer, or still, or the next one. The list beside the camera has every card you scanned, and stays until you press **Done**, even when you look at another page in between.

**Camera** has the rest:

- **Use**, **Zoom** and **Brightness**, as far as the camera has them. A phone's lenses are cameras of their own, so if the wrong one opened, pick another here or with **Switch camera**.
- **How closely it looks**: Careful sends a larger picture and waits a little longer for the card to lie still. Quick is faster.
- **Only these sets** narrows the search to the sets you are scanning, which is faster and more accurate.
- **Card language**: the language the cards are printed in.
- **If it keeps missing cards**: how much of the frame a card has to fill, how long it has to lie still, and what the last scan was made of.

Bindarr scans the game you're in. When a card looks like one of another game you collect, it says which and offers to switch, with the camera still on. It can tell only for games that have a catalog.

A card that isn't in the catalog is reported as missing, with the nearest matches underneath, never guessed. How complete a catalog can be depends on the card data for that language: the Catalogs page shows what a catalog holds against what the provider lists.

The pipeline and its accuracy measurements are in [PROJECT.md](../PROJECT.md#image-identification-pipeline). Scanning on a phone with no server is covered in [MOBILE.md](../MOBILE.md#scanning-on-the-phone).
