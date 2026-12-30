# App Store listing

What goes on Bindarr's public App Store page (App Store Connect, Distribution).
The texts for beta review are in [app-review.md](app-review.md).

## Name

```text
Bindarr
```

## Subtitle (30 characters)

```text
Track your trading cards
```

## Promotional text (170 characters, can change without a review)

```text
Press "Try the demo" on the sign-in screen to look around with sample cards. No account needed.
```

## Description (4000 characters)

```text
Bindarr keeps track of your trading cards: what you own, what it's worth, and which binder pocket it's in.

Keep your collection on your iPhone or iPad with no account, or connect to a Bindarr server you run yourself. To look around first, press "Try the demo" on the sign-in screen.

ADD CARDS
• Scan a card with the camera. Bindarr recognizes it from its artwork.
• Search by name, set or number, or tick off the numbers in a set.
• Import a list from Moxfield, Archidekt, ManaBox, Deckbox, Dragon Shield, TCGplayer and others.

KNOW WHERE EVERYTHING IS
• Set up your binders page by page and your boxes row by row.
• Open a card to see the binder and page it's on.
• See which cards aren't put away yet.

FOLLOW THE VALUE
• Market prices for your cards, and how they change over time.
• What you paid beside what a card is worth now.
• Graded cards with their grade, and sealed boxes and packs.

BUILD DECKS AND FINISH SETS
• Build decks from the cards you have, and see what you're short of.
• Check a deck against its format's rules.
• See how far along each set is and which cards are missing.
• Keep a wishlist and as many other lists as you like.

SHARE WITH FRIENDS
• See the cards your friends add, and react to them.
• Share a binder, or ask for a trade.
• Friends never see what you paid or what your cards are worth.
• On an iPhone or iPad without a server, Friends is off until you turn it on.

GAMES
Pokémon, Magic: The Gathering, Disney Lorcana, Riftbound, Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited, the Gundam Card Game, Marvel Champions and Cyberpunk TCG.

YOUR DATA STAYS YOURS
Your collection is stored on your device or on your own server. The developer runs no accounts and receives none of your data. Bindarr is open source.

GOOD TO KNOW
• Scanning needs a one-time download for each game, and iOS or iPadOS 16.4 or later when used without a server.
• Marvel Champions has no prices and no scanning.
• Card details, pictures and prices come from outside card databases, so looking them up needs an internet connection.
• Without a server, two people can only exchange posts through a friend they share who has one. Share links and price alerts also need a server.

Bindarr is an independent app. It is not made, endorsed or sponsored by the publishers of these games. Card names and artwork belong to their owners.
```

## Keywords (100 bytes; no spaces after commas)

Game names are left out on purpose: they are other companies' trademarks, and
Apple refuses keywords that use them.

```text
tcg,ccg,collection,binder,scanner,deck builder,price,value,collector,card game,wishlist,graded,sets
```

## Addresses

| Field | Value |
|---|---|
| Support | https://github.com/thenotoriousJeremy/bindarr/issues |
| Marketing (optional) | https://bindarr.dev |
| Privacy policy | https://bindarr.dev/privacy/ |

## Screenshots

In [app-store/](app-store/), numbered in the order they go in. JPEG, no transparency.

| Folder | Size | App Store Connect's display |
|---|---|---|
| `iphone-large` | 1320 × 2868 | iPhone, large |
| `iphone-medium` | 1206 × 2622 | iPhone, medium |
| `ipad-13` | 2064 × 2752 | iPad, 13-inch |

They show the app's own demo, run in a browser at the size of each device. The
prices are the ones in the demo's sample cards; the price history is made up. The
strip that says "demo" is hidden.

The iPhone medium and iPad 13-inch sets are required, the large one is optional.

### Header and search results

In `docs/store/app-store/creative`. Both are optional. The cards in them are our own drawings, with no publisher's art.

| File | Size | Where |
|---|---|---|
| `product-page-header.png` | 3840 × 1646 | Header |
| `search-results.jpg` | 3840 × 2560 | Search Results |

## The other questions

The first version has no "What's New" field. These answers describe the app as of
2.2.1. Check them again when Friends, prices or outside services change.

| Question | Answer | Why |
|---|---|---|
| Category | Primary: Utilities. Secondary: Entertainment | A collection tracker, not a game |
| Price | Free, no in-app purchases | |
| Availability | Every country except France and China mainland | The export answers say the app isn't distributed in France. China mainland asks for a security assessment and an AI content filing |
| Mac and Apple Vision Pro | Off | Never tried there |
| Encryption | Standard algorithms, in addition to Apple's. Not in France | Friends' posts are encrypted with tweetnacl. "None" would be untrue |
| Content rights | Uses third-party content: yes | Card names, pictures and prices. Apple also asks you to confirm you have the rights to it |
| App privacy | Data Not Collected | Apple counts data the developer or a partner can access. Bindarr's developer gets none, and there are no analytics or ads |
| EU trader status | Trader, declared by the developer | Without a declaration, Apple leaves the app out of the EU |
| Sign-in required | Off | The demo needs no account |

### Age rating

| Question | Answer | Why |
|---|---|---|
| Parental controls, age assurance | No | |
| Unrestricted web access | No | Links open in the browser |
| User-generated content | Yes | Friends see names, pictures, binders and notes |
| Social media | Yes | The feed. It only reaches friends, but Apple's definition makes no exception for that. This answer gives a rating of 13+ |
| Messaging and chat | Yes | Trade offers carry a note and an answer. There is no chat |
| Advertising | No | |
| Gambling, simulated gambling, contests, loot boxes | None | Sealed products are ones the user bought and opened. The app sells and draws nothing |
| Shared location, dating, health topics | No | |
| Violence, sexual content, horror, drugs, profanity, medical | None, but fantasy violence and weapons: infrequent | Card pictures show fantasy fights, swords and blasters |

Apple works out 13+ from these, 15+ in Korea and 16+ in Brazil.
