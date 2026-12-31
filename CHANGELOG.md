# Changelog

All notable changes to this project will be documented in this file. Each
release also carries fuller notes on its
[GitHub release](https://github.com/thenotoriousJeremy/bindarr/releases).

## [Unreleased]

### Fixed

- **Sets says when a game's card list isn't available yet**, with a button to try again.
  The page used to show a spinner forever.
- **A new game reaches the TCGCSV mirror on its next run**, even when TCGCSV has no newer
  data. That run downloads only the new game.
- **Sets without a picture.** A Pokémon set whose symbol is missing or does not load shows
  its logo, or else its most valuable card.
- **Sets listed twice.** 22 English Pokémon sets (the McDonald's collections, the Trainer
  Galleries, 30th Classic Collection...) were in the list a second time, mostly without
  pictures and prices. That one is hidden, unless somebody has a card of it.
- **Cards that stayed grey although a picture was named for them**, such as the red, green
  and blue Mew of 30th Celebration, show TCGplayer's picture.
- **Spanish, Portuguese, French, Italian and German cards without a picture** show the
  English card's, and say so. A scan catalog you build for one of these languages covers
  them too, such as the Portuguese Shiny Vault.
- **Promos without a picture**, such as Garchomp & Giratina GX (SM193), show TCGplayer's in
  the search and in those languages too.

## [2.2.1] - 2026-12-30

### Added

- **You can delete your own account.** Under Settings, with your password. Friends on other
  servers that can be reached delete your posts right away.
- **Terms before you post.** The feed asks you once to agree to the terms of service.
  Until you do, nothing new of yours is posted or shown. **After updating, open the feed and
  press Agree to go on posting.** Friends using an older app have to update it to turn the
  feed on.
- **Offensive words are refused** in your feed name and notes, and starred out in what friends
  send.
- **Reports:** you can report a friend, and an admin can delete a reported post.
- **Privacy policy, terms and a contact address** on the login screen and under Help.
- **AGS slabs.** Pick AGS as the grader when you add or edit a graded card. There is no price
  source for them yet, so set a custom value.
- **The grades 4.5, 3.5, 2.5 and 1.5**, for every grader.
- **The cert number of a slab opens its page at the grader**, for PSA, TAG and AGS.
- **Swipe to turn two binder pages at once.** On a tablet or an open foldable a swipe did
  nothing before.
- **Eight tabs on an open foldable held upright**, Storage among them, in place of five.
- **What a half-scanned box still has to give.** With only some of a box's cards in,
  its page says how much of the price no card carries yet.
- **Cyberpunk TCG.** Search, collect, price, sort, scan and build decks. It's off until you
  turn it on. Decks take 3 Legends, 40 to 50 other cards and at most 3 copies of a card,
  counting its other printings. The RAM limit isn't checked.
- **UK prices for Pokémon cards**, optional and off by default. Set `WHATTRACK_KEY` on the
  server and pick WhatTrack under **Admin → Server settings**. Prices are in pounds, and
  each says whether it comes from UK sales or is an estimate.
- **Manage a collection together.** Under **Settings → Manage together**, pick one or more
  users of your server. They open your collection from their account menu, with their own
  login, and can add, edit and delete cards there. The history of a card says who changed
  it, and what they delete goes to your trash. Your notes, trades, backups and account stay
  yours.
- **Open a pulled card from its product.** On a sealed product's page, press a card under
  **What you pulled** to see or change it.

### Changed

- **The phone apps no longer offer updates from GitHub.** They come from the store.
- **The Android app is smaller**, as Google Play asks.
- **The setup code is asked for behind a proxy on the same machine** that passes on a public
  address.
- **The iPhone app's icon has a bigger logo.**
- **An open binder fills a foldable's screen** when you hold it sideways, two pages side by
  side. An iPad mini shows it the same way.
- **Product maps have their own panel under Admin.** Sealed products are found through them.
- **More room on a flip phone's outer screen.** The header scrolls away with the page, the
  cards stand three across, and the scanner's buttons moved to the side, so the card gets
  the whole height.
- **More cards on a foldable opened on its side.** A lower header and smaller pictures.
- **Another member's list of what is in a product no longer changes your purchases.**
  Opening one adds what the list said when you saved the purchase. A list you were never
  shown adds nothing. Your own lists and an admin's work as before.

### Fixed

- **Deleting a user left a friend who never answers** in other users' lists.
- **Changes waiting for a server showed up in the phone's own collection** after you
  switched to the app without a server.
- **Saving a card's picture could close the iPhone app.**
- **A backup of a server or the demo counted as a backup of the phone's collection.**
- **A stack of copies opened as one card** in Storage on a phone without a server in
  airplane mode.
- **A price update on the phone could hang** after the Pokémon TCG API didn't answer once.
- **Reporting an offer without a server said an admin would see it.**
- **New servers had no way to load sealed products.** The button was hidden unless another
  scan catalog was in use.
- **New binder or box couldn't be finished on some phones.** The dialog was taller than the
  screen and didn't scroll.
- **The back arrow in the search was white on white** in the Pokémon theme.
- **The heart on a search result was cut off** where the pictures are small.
- **Sorting a full binder lost sight of cards.** Cards that no longer fit go to Unsorted,
  Bindarr says how many, and Undo brings them back.
- **A card taken out of a box kept its share of the price.** The share goes back to the
  cards still in the box. A price you typed yourself stays.
- **A total you typed for a box was forgotten when more cards were added.** It holds now,
  until you change the price of the box.
- **A planned card could be moved to a binder that doesn't allow its game.**
- **Restoring a backup accepted lists of contents the app itself refuses**, such as a
  product that contains itself. It also left a deck marked as taken out when none of its
  copies came back.
- **The container didn't start with certificates mounted read-only inside the data
  folder**, or with a broken link in it. The examples now mount them at `/certs`.
- **A taken HTTPS port stopped the whole server.** It is logged, and plain HTTP goes on.
- **A webhook asking for a very long wait kept the server busy.** Bindarr waits an hour at
  the most, and gives up on a message after being told to wait 12 times.
- **Maintenance scripts run with `docker exec` could leave files the server can't open.**
- **Friends could open a binder of a game you don't share**, empty and with its name, by
  guessing its number. It is refused now.
- **Turning on Friends without a name used your whole username**, which can be an email
  address. Only the part before the @ is used now.
- **`FRIENDS=local` still made one call when you blocked a friend on another server.**
- **Uploaded pictures are checked more strictly**: photos and pictures only, up to 64
  megapixels. A profile picture can no longer claim a false size.
- **Scans sent to the API as a sideways photo** are turned the right way first.
- **The phone app waited while it downloaded several things at once** in the background.
- **The demo no longer updates prices and sets in the background.**
- **Changes made offline**: grades can be edited, and one more copy can be undone from the
  table. Sending stops cleanly when the phone is full, and asks you to log in again when
  your session has ended. After you restore a backup, old cards no longer show up offline.
- **A change whose connection dropped was called "not sure it was saved"** while the server
  was still saving it.
- **Links to shared tags and to the wishlist didn't work when copied in the phone app.**
- **One damaged card could empty a whole page of cards.** It is shown without the damaged
  part now, and a shared page that fails says so instead of staying blank.
- **Prices were refreshed hours too late or too early** on servers not set to UTC.
- **A scan data build could hang on a download that stopped.** It gives up after two
  minutes without data.
- **The record of sent notifications kept growing.** It is cleared after 90 days.
- **Restoring a graded card whose certificate number is in your collection again** removed
  the old card from the trash. It stays there now.

## [2.2.0] - 2026-12-27

### Added
- **Marvel Champions.** Turn it on under **Settings → Games**: the core set and every hero, scenario and campaign pack, with cards and pictures from [MarvelCDB](https://marvelcdb.com). Storage, lists, trades and sets work as in any other game. There are no market prices and no camera scanning.
- **Add whole packs.** A Marvel Champions pack always holds the same cards, so tick the packs you have under **+ Add → Whole packs** and every card goes in, as many times as it's in the pack. They can go into a new box each, one binder or box, or Unsorted. Undo takes it all back.
- **Marvel Champions decks** are checked against the game's rules: one hero with all of their cards, the aspects, copy limits and 40 to 50 cards. You can paste a list copied from MarvelCDB, hero included.
- **Riftbound is in the mobile apps**, with or without a server. Until now only the web version had it.
- **[Terms of service](TERMS.md)** for the apps, the server, the website and the demo.

### Changed
- **The Add button for selected cards is no longer red**, in the search and in sets. It looked like Delete.
- **Custom cards don't show $0.00.** Nobody prices them, so they show a value once you set one.
- **Riftbound decks have no Draw a hand.** It dealt seven cards and set six prize cards aside, and Riftbound has no prize cards.

### Fixed
- **Draw a hand follows each game's own rules.** It always drew seven cards and, outside Magic, set six prize cards aside, which only Pokémon has. The hand now has the size the game says. One Piece sets life cards aside, Digimon security cards and Gundam shields. Leaders, heroes, equipment and the Extra Deck are never in the hand.
- **Draw a hand leaves the commander out** in Magic's Commander and Brawl.
- **A smaller hand is only offered in Magic.** In the other games a new hand has as many cards as the first.
- **Home shows the sets you're working on when you've finished four or more.** The finished ones took their place.
- **After you add a precon on a phone, the message with Undo is in sight.** The page stayed scrolled down.
- **Sideways cards are shown whole**, lying on their side, in the search, in sets and in a deck's pictures. Riftbound's battlefields were cut to their middle there.
- **A Riftbound card opened from its set shows its text and numbers**, also when you don't have it.
- The details of a card you don't have no longer end in a stray 0.
- An exported CSV leaves the rarity empty for a card that has none. It said Common.
- On Android without a server, the feed said it couldn't load somebody's posts when they had nothing new.
- On a phone without a server, the scanner left out some of your games if you opened it right after starting the app.

## [2.1.1] - 2026-12-26

### Fixed
- **The iPhone app is on TestFlight again.** Apple refused the 2.1.0 build. Nothing else is different from 2.1.0.

## [2.1.0] - 2026-12-26

### Added
- **A sale, gift or trade keeps a record of each card that left**: its notes, tags and the sealed product it was opened from, also after the trash is emptied. Nothing shows it yet; it's in your account backup.
- **Not wishlisted** in an open set shows the cards you neither have nor have on a wishlist. With **Any version counts**, another number of the same card counts too. Thanks [@ragingivy](https://github.com/ragingivy) ([#256](https://github.com/thenotoriousJeremy/bindarr/pull/256)).
- **Open a box in the scanner.** Enter what it cost, or pick a sealed one you have, and scan. The price is split over the cards, more for the dearer ones ([#255](https://github.com/thenotoriousJeremy/bindarr/issues/255)).
- **Plan cards into the empty pockets of a binder arranged by hand.** Press a pocket and pick a card from your wishlists; it shows greyed out, and the binder shows what the cards still to buy would cost. Filing keeps the pocket free and puts your copy there when you put it away in that binder ([#257](https://github.com/thenotoriousJeremy/bindarr/issues/257)).
- **Scanning custom cards.** An admin can build a catalog of your custom cards under **Admin → Scan catalogs**, and the camera scanner then knows them by their pictures. It's built from what's on your server, so nothing is downloaded. Thanks [@mooonbooot](https://github.com/mooonbooot) ([#241](https://github.com/thenotoriousJeremy/bindarr/issues/241)).
- **A timer for Auto-add** in the scanner, off until you set it under **Camera**. Once a card lies still, it counts down up to 5 seconds, set in quarter-second steps, with a rising tone, then clicks and scans the card. Take the card away to cancel.
- **An open set has the filters of the Cards page**: words, rarity, type, cost, price and the search syntax. **Gray out missing** can be turned off to see every card in color.
- **A backup holds your binder art and the cards of decks you've taken out.** Restoring one used to lose both. A backup carries up to 48 MB of pictures.
- **Adding a deck to your collection has Undo.**
- **A card's history shows when it was put away or moved to another pocket.**
- **The phone's screen stays on while you scan.**
- **An app that keeps your cards on the phone shows the date of your last backup file.** On Android it also warns when your cards are too big for Google's own backup (25 MB).

### Changed
- **Cards scanned out of an opened product share its price by value**, no longer evenly. A price paid you typed stays, and cards you sold keep their share.
- A catalog build reads a card's added picture (one uploaded on your server) before the card database's, the same one the app shows.
- **Every message can be closed**, not only the ones that say something went wrong. Thanks [@nunezruj88](https://github.com/nunezruj88) ([#245](https://github.com/thenotoriousJeremy/bindarr/pull/245)).
- **Pasting a list into a deck adds to it.** **Use the list's counts instead of adding** replaces the counts, as before. Only exact names match, and the cards you don't have are listed as **Missing**.
- **Changing or resetting a password removes the user's API key.** Create a new one for whatever used it.
- **Restoring a backup empties the trash.** An older **Undo** would have added its cards a second time.
- **Home and Cards are faster with many cards.** With 20,000, Home for all games takes about 1 second, before 4 to 5, and restoring a backup about 5 seconds, before 90.
- **Back asks before it closes a form you've typed in.**
- An exported CSV has a **Page Number**, and an import into a new or empty binder or box puts each card back in its page and pocket.
- **The phone apps need Android 8 or iOS 16, or later.** Before, Android 7 and iOS 15 were enough.
- The server keeps up to 64 MB of its database in memory. Set `SQLITE_CACHE_MB` lower on a small one.

### Fixed
- **A deck takes cards from its own deck box first** ([#259](https://github.com/thenotoriousJeremy/bindarr/issues/259)). Two decks sharing cards, such as two precons, sent you to the newer deck's box. A box is a deck's own when its name holds the deck's name; other decks' boxes are now the last place looked.
- **"Quantity, high → low" sorts your cards by how many copies you have**, on a shared collection too. It didn't change the order before. Thanks [@richsoni](https://github.com/richsoni) ([#254](https://github.com/thenotoriousJeremy/bindarr/pull/254)).
- **A binder's fixed pockets and filing rules offer Pokémon sets in every language**, not only the English ones. Thanks [@ragingivy](https://github.com/ragingivy) ([#258](https://github.com/thenotoriousJeremy/bindarr/pull/258)).
- **Pokémon cards you don't own have their rarity and type**, also the Japanese ones and the ones only TCGplayer lists. Many had only a name and a number until you added them, so filters missed them. TCGplayer doesn't give the type of its Japanese cards.
- **A card whose rarity isn't known no longer turns into a Common** when you add it. **None** means no rarity is printed on the card.
- **The server could get stuck and lose what you saved.** After a big change, such as deleting 2,000 cards, saves could look fine and be gone at the next restart. Its log said `cannot start a transaction within a transaction`.
- **Adding, editing and deleting cards works over plain `http`**, at an address such as `http://192.168.1.10`. It has been broken since 2.0.0. The copy buttons work there too.
- **English Pokémon cards that share a number with another version get TCGplayer prices again.** They kept the price from the day you added them, so your totals may change.
- **Magic and Lorcana cards keep their price when Scryfall or Lorcast has none that day.** A search could set it to 0. A card also no longer takes the price of its foil when only the foil has one.
- **Scanning in one set can find all of its cards**, also the ones this server hasn't seen yet.
- **Undo after moving several copies with the edit form puts all of them back.** Some stayed behind.
- **A shared collection converts currencies before it adds them up**, and says which game each card is from.
- **A box you post shows friends only the games you share.** Post a box again to update an older one.
- **A trade is only agreed once you agree to it.** A friend's changed server could say you had.
- Lowering a count keeps the copy a deck has out, and a deck lets go of a copy you change to another printing.
- Wishlist alerts work for games with TCGplayer prices only, and a graded price is for the right card number.
- Cards you get in a trade keep their condition and finish.
- Number boxes let you clear them and type.
- Server settings can't be saved before they've loaded. The defaults could replace yours.
- Offline, a set counts the cards you've added or deleted, and changes also wait when a proxy says the server is down.
- The pockets of a binder open with the keyboard, and more fields have a name for screen readers.
- Pages move less while they load, Sets most of all.

## [2.0.2] - 2026-12-24

### Added
- **Buy a list's missing cards on TCGplayer in every game.** Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited and Gundam lists have the button now too.
- **Search eBay for a card**, from its menu or the new cart next to each card on a list. On a list, the search stops at your max price.

### Changed
- **A server with two or more cores matches a scan faster**: on a small one it takes about 0.1 seconds instead of 0.2.
- **Every text in the app is rewritten in plain words**, with about a third fewer of them. Explanations that said nothing new are gone, and errors say what to do next.
- **One name for each thing.** Containers, locations and places are now your binders and boxes, copies that aren't in one are **Unsorted**, a deck is **taken out** and **put back**, People and server is **Admin**, and Look is **Appearance**.
- **Symbols where they're shorter**: `17/165`, `×4`, `≥`, `−$12.50`, `Low → high`.
- **The heart only means your wishlist.** The button that lists a deck's missing cards has a list icon now.
- **The docs are rewritten the same way**, the user guide and the friends guide above all.
- **The ten other languages are redone from the new English**, with one name for each thing there too. A machine wrote them, so corrections are welcome. See [Translating](docs/TRANSLATING.md).

### Fixed
- **Try the demo** and **This device** open when pressed as soon as the app starts. A press in that moment was undone, and the app said it couldn't start.
- **The language picker on the Sets page** shows its language on a phone again. It had shrunk to an empty circle.
- **One Piece cards show their rarity and sort by it.** Their rarities are codes such as `SEC`, which Bindarr read as Common. Gundam's special printings (`C+` to `LR++`) had the same problem, and now sort above Legend Rare. If you keep a binder or box in rarity order, sort it again to move the cards already in it.
- **Flesh and Blood's Majestic, Fabled and Marvel cards no longer say COM**, and Majestic has the gold border.
- **Binder pages in the phone app's demo start at the first pocket.** Each page's first card was shown last.
- **The scanner takes the photo of a card in your hand on slower phones too.** It counted how many times in a row it had seen the card lie still, so the longer a phone took for each look, the stiller you had to hold the card, until all it said was "Hold still". It goes by time now. The photo is also the picture the card was found in, not a later one.
- **The scanner reads the camera faster, most of all in the Android app**, where it was slower than in the phone's browser. After each look it waited for the camera's next picture, even with a newer one already there, so a little more work cost a whole picture. In the app each picture also waited until the page had nothing else to do.
- **The phone app and the demo don't freeze anymore** when a search has many cards to look up, or when you search while prices are updating.
- A custom value isn't called the market price anymore. A card's **Prices** tab shows both.
- **Admin** shows 0 cards for a user who has none. It said 1.
- The **Custom cards** tile in Settings and the selected row at the side of **Cards** are readable again.
- Search doesn't show a negative number of missing cards when a set's card list couldn't be loaded.
- **More of the app is in your language**: the pages and rows of a binder or box, **Unsorted**, **Custom cards**, the languages of your cards, and the names on dividers. They were always in English.
- Sort rules can be moved with the keyboard: Space, the arrow keys, Space again.
- Dropdowns on a phone don't cut off longer texts anymore, such as the order of a new binder in German.
- A shared collection counts its **different cards** right, and lists each card once under **Most valuable**.
- The name of a divider in a binder isn't cut off anymore.
- A card in another language has the same name everywhere. Some pages kept the English one until you came back to them.

### For developers
- [docs/WRITING.md](docs/WRITING.md) has the rules for texts and the table of names.
- Server errors are worded differently. Clients should check `code`, not the text.

## [2.0.1] - 2026-12-23

### Added
- **A profile picture.** Add one on your profile or in the feed's settings, and friends see it next to your name, on other servers and phones too.
- **A page for everybody on the feed.** Press any name or picture: a friend's, Jeremy's or your own, which has your posts.
- **A switch that turns the feed off**, in Settings under Look. Nothing is posted or received, the tab goes, and Bindarr opens on Home. Your friends and posts are kept.

### Changed
- **Follow Jeremy is offered once**, in the setup wizard or on the feed while you have no friends, and not again.

### For developers
- The iPhone app is built with Xcode 27 and the iOS 27 SDK, which Apple requires from April 2027, and starts the way that SDK needs (`SceneDelegate.swift`). Pull requests that touch native code start it in a simulator (`ios.yml`).

## [2.0.0] - 2026-12-23

### Added
- **A demo in the phone app.** **Try the demo** on the sign-in screen opens the whole app with sample cards, binders, decks and two sample friends, with no account or server. It's kept apart from a collection on the phone and deleted when you leave.
- **Bindarr opens on the feed**, once you've turned Friends on, and its tab comes first. Home is the next one. Turn the Feed tab off in Settings and it opens on Home as before.
- **Follow Jeremy**, who makes Bindarr, and see the cards Jeremy posts in your feed. It goes one way: Jeremy doesn't see yours. Off until you press it, and `FRIENDS_FOLLOW_URL=off` removes the button from a server.
- **A feed that starts with something to do.** Without friends yet, it lists the people on your server and offers Follow. Posts by one person on the same day are folded into one, older posts load as you scroll, and one button holds the five reactions.
- **Friends in the setup wizard**: turn it on, choose your name, and follow or add somebody. It can be skipped.
- **Up to 1,024 friends**, and posts are compressed before they're encrypted.
- **Everybody on your server is there to add, by default.** Friends is on for every account on a server with more than one, so nobody has to turn it on first to be found. The Feed says so with a button to turn it off, nothing from before is posted, and whoever turned Friends off stays off. Admins can turn it off for the whole server under People and server (**Members can find and add each other on the Feed**).
- **Add people on your server straight away.** Everybody on it with Friends on is listed on the Feed page, and **Add** makes you friends without waiting for an answer. They're told, and can turn this off in the Friends settings to be asked first.
- **One game at a time.** The name at the top of every page is the game you are in, and pressing it switches: your cards, sets, storage, decks, lists, sealed products, trades, Home, the scanner, imports and the search box go with it, so nothing asks for a game any more. **All games** in the same menu looks across them, with one search for every game, and **Choose games** picks the ones you collect. Something of another game that you open switches to that game, with a way back, and a list, binder or box with cards of several games says so and can show them all. Each browser tab can be in a game of its own.
- **Your games side by side.** In All games, Home lists each one with its cards, what they are worth, the change, and how many are not put away (`GET /api/stats/games`).
- **The scanner says when a card is of another game.** Hold a Magic card up while you are in Pokémon and it says so, with a button that goes on in Magic. The camera stays on (`/api/scan-match` takes `others` and answers `looksLike`).
- **One search box, on every page.** Type a card's name, number or set, or all of them at once (`charizard 151 holo`, `006/165`), and your own copies come first, with the binder, page and slot they are in, then every other card of the game, as you type. **+** adds one where you are and **−** takes one out, both with Undo; pressing the card opens it. `/` jumps to the box from anywhere, and the arrow keys and Enter do the rest. It understands sets by name or code, years, finishes, conditions, languages, card types, rarities, prices (`under 5`), containers (`in kanto binder`), tags, grades (`psa 10`), `missing`, `wanted` and `duplicates`, shows how it read the line, and each part can be taken out again. A misspelt name is corrected, and says so; words that are only found in another game say which. Scryfall's search words work too, and for Magic all of them (`GET /api/find`).
- **A page of everything a search found**, with a link you can keep (`/find`): all cards, yours or the ones you want, narrowed by set, rarity and price, as pictures, a list or a table, by name, price or newest. **Select** picks several, to add one of each or put them on a list, and a Magic search also names the ready-made decks it fits. Magic's cards are listed once each, and pressing one shows its printings (`GET /api/find/all`, `/printings`).
- **Cards nobody has looked up yet are found too.** A game's list of cards is fetched the first time the game is searched and every few days after that, in the background. Pokémon on TCGdex and Magic keep only the names, numbers and pictures of cards you don't use, so prices are still only updated for the ones you do. Without a connection the box searches your own cards.
- **+ Add, on every page**: find a card, scan, type a run of numbers, a graded slab, a file or a pasted list, a ready-made deck, or a sealed product. It takes the place of the Add/Remove Cards page; its address opens this menu.
- **Type a run of numbers, on a page of its own** (`/numbers`), which was Rapid add. Pick a set, and each number shows its card while you type it. Several go on one line (`12 14f 20x3`), into a container if you like, and the ones you added stay on the page to count up, count down or open. It takes cards out as well, which then wait in the trash.
- **Scanning goes on while you decide.** The scanner has a page of its own (`/scan`), with the cards of the session beside the camera: count them up or down, open them, send them all to a container. A card it isn't sure of, or one that looks like another, waits there as a question, with your photo next to the closest cards, and doesn't stop the next scan. On a phone the camera fills the screen.
- **A graded slab, on a page of its own** (`/slab`). Type its certificate number, or scan the code on the label on an Android phone or a Mac, and see the slab before it goes in: the card, the grade in words, how many got that grade and how many a higher one. A label that fits several printings asks which it is, one of another game switches to it, and a slab you already have says so. Slabs of BGS, CGC, SGC and TAG can be added there too, by finding the card. The slabs you added stay on the page, where one press asks what they sell for if you have a key for that.
- **Bring in a list, on a page of its own** (`/import`): drop a file, choose one or paste text, of any game. You see how many cards were found, and only the lines that aren't clear are asked about, each with what is off ("spelled differently", "no such number") and the card it could be: **Yes**, **Another**, or **Yes to all**. What an earlier import brought is skipped, so the same file can be brought in again when it has grown. The cards go into a container you pick, or where a ManaBox or Bindarr file says, and containers you don't have yet are made. One Undo takes it all back.
- **A ready-made deck, on a page of its own** (`/precons`). Find it by its name or its set's ("ixalan"), and see what is in it, what it is worth today and how many of its cards you already have. It goes in as cards, as a deck, or both, and can get a deck box of its own in Storage. One Undo takes it all back. Its cards are recorded at that day's value, as other cards you add are, and etched ones as etched.
- **Sets of Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited and Gundam** can be opened and completed under Sets. They were only in the search.
- **A tab for everything you use, and one menu for the rest.** Home, Cards, Sets, Decks, Storage, Sealed, Trades and Notes each have a tab, in words on a computer and at the bottom of a phone. The round button at the top right has your settings, sharing, backups, People and server (which was Admin) and Help. Tabs you don't use can be turned off in Settings, and move there too.
- **Everything about your cards on one page.** Cards has your lists, wishlist, tags, saved views and the trash at its side, with how many cards each holds, and cards that aren't put away, for trade or favorites. On a phone they are behind the page's name. Each has its own address, and old links to lists still work.
- **The most you'd pay, on every list.** Set it beside a card (**Up to**) and the price turns green once it is that low. Which printing, the condition and how many are changed in place, cards are added without leaving the list, and what is missing opens on TCGplayer.
- **A Home that says what there is to do.** Cards that aren't put away, offers waiting for your answer, and the cards whose price moved more than 20% this week, each a press away (`GET /api/stats/todo`). Above it is what your cards are worth and what prices did to that in 30 days, a year or since your first card.
- **Home in numbers** (`/stats`): what you paid, what those cards gained, what selling made, and your cards by set, type and rarity. Press a bar to see the cards behind it. Cards with no price paid are counted, and left out of the gain.
- **Sets starts with the ones you're collecting**: the three closest to complete, with what the missing cards would cost, then every set of the game with how much of it you have, by date, name or completion. A set can be copied as a list, wanted or bought in one press, and pressing a card opens your copies of it, or adds it.
- **Trades says whose turn it is and who comes out ahead.** It opens with the offers waiting for you and the ones waiting for them, each with its pictures, what it is for and how far ahead you'd be. An offer has a page of its own, with both sides and what they come to. One form makes any trade: with somebody here, with somebody who isn't on Bindarr, a gift or a sale. Your trade binder and the people you trade with are beside it, and sales have a page with what each fetched, what you paid and the profit.
- **An opened card stays beside the page.** Go from card to card with the arrows while your cards stay in view. It lists your copies by kind and place, to count up or down, and pressing one changes it: the form asks whether you mean just this one or all of them, so there is nothing to split off first. Every printing is there with how many you have, and what your copies cost and gained. The same panel opens from the search box, Sets, Storage and Home.
- **One bar for the cards you select**, at the bottom of the page: put them in a container, a deck or a list, mark them for trade, edit, sell, export or delete them. It is the same on Cards, Sets and in Storage. **Edit** can also share one total out as what you paid (`purchase_split` in `POST /api/collection/edit`), and it can be undone.
- **What's new, in the account menu**, says what changed and where the things are that moved. Press one to go there.
- **Keys for everything.** `A` adds, `1` to `8` go to the tabs, `/` or Ctrl K to the search box, and `?` lists them all. On a page of cards the arrows move, Enter opens, Space selects, `+` and `−` change how many you have, and Delete moves the card to the trash.
- **The table is for changing things.** Press any cell to change it, a container or a note included. Pick your columns, tick cards to edit them together, and export what you see.
- **A sale has a date.** Write down last week's sale for the day you made it (`sold_on` in `POST /api/transfers/external`), and see how far ahead you come out before you save.
- **Every text is translated** in the ten languages besides English, which used to cover less than half of the app. A machine wrote the missing ones, so expect some odd wording: each is on a list until somebody who speaks the language has read it, and correcting one takes it off. `npm run check:locales` says how complete each language is, `npm run locales:fill` adds what is missing. See [Translating](docs/TRANSLATING.md).
- **New binders keep each card in its pocket.** A new card takes the next empty pocket and nothing already filed moves, so your real binder stays in step. "Sort automatically" is a choice when you create a binder, and later in Container Settings. Binders you already have stay as they are.
- **A look for every game.** The app changes with the game you're in: Pokémon, Magic, Lorcana, Riftbound, Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited and Gundam each have their own type, shapes, colors and way of mounting a card. **Settings → Look** can give a game another look, keep it all plain (light, dark or like your device, with a touch of the game's color), or use one look for everything, LCARS included. It follows your account (`look` in `ui_prefs`). If you had chosen a theme, you keep it: Light and Dark become the plain looks, the others one look for all.
- **Every filter in one list you can type in.** Type "foil", "over $20" or the name of a binder and press Enter, or look through the list: each value says how many cards have it. What is on shows as a chip above the cards, and pressing it takes just that off. The search syntax still works in the same box.
- **Any search can be kept as a view.** Press **Save as a view** under a search, and it's beside your cards, on every device.
- **Nearly everything can be undone, so Bindarr hardly asks "are you sure?" any more.** Delete a deck, a list, a note, a tag, a saved view, a container, a page, a sealed purchase, a person you trade with or binder artwork, and it's done at once, with **Undo** beside it. It then waits in the trash for 30 days with everything that was in it, and comes back whole: a deck with its cards, a container with its pages and each card in its slot. Re-sorting a container can be undone as well. What can't be undone still asks: emptying the trash, putting a backup back, deleting an account, new share links and keys.
- **Change your cards without a connection.** Count, move, edit and delete them, or put them in a deck, at a show with no signal. The changes wait on your device, where you can see them and take them back, and are sent once your server answers, each exactly once. What can't be done any more is listed with the reason.
- **A link to a deck or a list you deleted says so**, and puts it back if it's still in the trash.
- **Text size and less movement**, in Settings, for this device.
- **Settings starts with Look, Games and Prices, and every section has a link and its own address**, such as `/settings#backup`.
- **Decks says what it is for when it is empty**, with buttons to create or import a deck.
- **Bindarr leaves pokemontcg.io by itself when it closes.** An install still set to it switches to TCGdex on 1 March 2027 and tells its admins. No card is renumbered, and old cards take TCGplayer's picture where it has one. See [When pokemontcg.io closes](docs/card-data.md#when-pokemontcgio-closes).
- **Friends: see what your friends add to their collections, and show them what you add.** It's a tab of its own. The cards you add are gathered into one post, sent 15 minutes after the last one, with **Post now** and **Don't post** until then. Imports are never posted. What you paid, what a card is worth, where you keep it and its notes are never sent. Posts with a card from your Wishlist are marked, friends can react to a post, new posts and reactions are counted on the tab, and **Ask me before posting a card** holds back cards worth more than an amount you choose. [docs/friends.md](docs/friends.md) has the details (`/api/friends`).
- **Friends on other servers and on phones, with nothing in between.** Send a friend code as a link or a QR code, and your Bindarr and theirs swap posts directly, encrypted. Only one of the two has to be reachable from outside. If neither is, a friend you both have can hold the posts for you, without being able to read them. It works in the phone app without a server too, and a full backup brings your friends along to another server or phone.
- **Open a friend from their name, share a container, and ask for a trade.** A friend's page has their posts and whatever they let friends look at: their collection, what they have for trade, their containers, their Wishlist. You choose what yours shows, and it's nothing until you do. A binder or box can be posted as it is laid out, with a note. Pick cards anywhere on a friend's page to ask for a trade; they accept, decline or offer something else, and once the cards have changed hands Bindarr can update each side's collection. Posts, the feed and finished trades can be cleared, and a full backup holds your own posts and trades.
- **Settings for whoever runs the server:** `FRIENDS=local` keeps friends to the accounts on it, `FRIENDS=off` removes the tab, and `FRIENDS_PORT` opens a port that answers friends' servers and nothing else. Posts that members report are listed under People and server.
- **Custom cards** ([#221](https://github.com/thenotoriousJeremy/bindarr/issues/221), [#212](https://github.com/thenotoriousJeremy/bindarr/issues/212)). Type in cards of a game or set Bindarr has no catalogue for: name, set, number, rarity, type, language and a picture. Turn on **Custom cards** under Settings → Preferences, then choose **+ Add → A card no list has**. They can be collected, stored, listed, traded and exported, and each set has its page under Sets; they have no prices, decks or scanning. Everyone on the server can find them; only the member who made a card, or an admin, can change it, its picture included, or delete it once nobody has it (`/api/custom-cards`).
- **Storage shows every binder and box at once**, with how full each is, what it is worth and how it is kept. Each has an address of its own, and **New binder or box** is one form instead of four steps.
- **Put cards away, one after another.** Bindarr works out where each card goes across all your containers and shows the page and pocket, or the cards it stands between. Say **It's in**, skip it, or put it somewhere else, or put the rest away at once and undo it if you like (`POST /api/locations/put-away`, `POST /api/locations/put-away/all`). "Unsorted" is now called "Not put away".
- **A box is a map you can press.** Every row is a strip colored by type with its sets marked, and the set you press is laid out below it. Flipping through is still there, in the box's menu. In a binder that keeps a pocket for each number, an empty one says which card it waits for.
- **Sealed, one product to a row.** How many are sealed and opened, what you paid, what one is worth now, the difference, and **Open one**. An opened box takes you to the scanner, and what you scan there is recorded as out of it, with its price shared over the cards. A purchase has a page of its own (`/sealed/12`) with your copies, **Sell one**, what came out of the opened ones and what's in one. A price left blank is now kept as unknown, not as nothing paid.
- **Decks that say whether you can play them.** Each deck shows three of its cards, its value, and where it stands, worked out from what you own: ready to play (and where it is kept), cards short (**Want them** puts them on your wishlist), not finished, or out since a date (**It's back**).
- **A deck on one page.** Find a card on the left and **Put in**, the deck in the middle, and on the right what it costs to play and whether it is ready. **Draw a hand**, **Copy as text**, a copy of the deck, and a cover card to pick.
- **Taking a deck out is a list by place**, which nothing changes until you have it all, and the same list puts it back.
- **A pasted list says how much of it you have** before the deck is made, what is missing and about what it costs.
- **Notifications about more than prices.** Get a message when a card you want is down to the most you'd pay (**Up to**, on any list), when a friend posts a card on your wishlist, when somebody offers you a trade or wants to be friends, and when they answer yours. Each channel picks what it is sent under **Settings → Notifications**: price moves, wishlist, friends and trades. A channel you already have gets the new ones if it was getting price moves.

### Changed
- **Messages stay long enough to use**: 12 seconds with an Undo, and what went wrong until you close it. They wait while you point at them.
- **Delete on a stack of copies takes the whole stack**, in the list of cards, and Undo brings all of it back. **−** takes one.
- **A card's history also lists trades and gifts, cards from imported precons, and an add that was undone.** These were missing from it.
- **There is one kind of list.** Wishlist, buylist, missing and custom are no longer told apart when you make one; the lists you have stay as they are.
- **Pages have shorter names**: Dashboard is Home, Collection is Cards, Browse is Sets, Deck Builder is Decks, and Trades & Gifts, which was under Add/Remove Cards, is Trades. Links to the old addresses still work.
- **The scanner's settings are one panel.** Camera, zoom, brightness, sets and language are in it, Scan Detail is Quick or Careful, and what tunes the detection is folded away. A scan counts against a limit of its own, so a long session no longer runs into the one for searches.
- **The search box and + Add stay in sight** while you scroll, and the tabs have a row of their own under them.
- **Bindarr opens in the game you used last**, on all your devices, instead of a default game from Settings.
- **Only the games you have cards of are shown**, until you choose. With no cards yet it is the four best known ones, as before. A game shows up by itself when its first card comes in, and **Choose games** turns any of them on or off.
- **A new binder or box is for the game you are in**, unless you let other games in. The ones you have stay as they are.
- **The games shown, the game used last and the currency follow your account** ([#220](https://github.com/thenotoriousJeremy/bindarr/issues/220)). They were kept in the browser, so another device, or a browser that clears its storage, started from the defaults again. The first sign-in after the update saves what that browser has.
- **Members are told who can add a card's picture** ([#218](https://github.com/thenotoriousJeremy/bindarr/issues/218)). A card with no picture says an admin can add one, where the button used to be missing without a word.
- **Storage has one menu per page or row, and one "File cards" button.** The menu holds everything you can do to a page, in words. File cards says how many cards go into which container, and shows you where each goes or files them all at once.
- **Large collections open much faster.** With 20,000 copies, the Dashboard's chart takes 0.3 seconds instead of 4 to work out, Trades & Gifts opens in under half a second instead of nearly three and no longer lags behind your typing, and a deck's Browse collection loads less than half as much.
- **Saving no longer waits for the disk**, which was slow on SD cards and hard disks. If the power fails, the last change or two can be missing; the database is never damaged.
- **The app downloads less.** The Docker image is about 100 MB smaller to download and the server downloads carry only the scanner files their own system uses. A first visit in the browser takes about 0.6 MB less, and offline mode works right after it.
- **The Android APK on GitHub is for phones and tablets only.** It leaves out the parts for Intel and AMD processors, so it no longer installs on an emulator or an Intel Chromebook.
- **Daily prices are kept for 90 days, then one a week.** Old prices are thinned only right after an automatic backup; set `PRICE_HISTORY_DAILY_DAYS` to keep them longer, or `0` to keep them all. **The first start after the update rewrites the price history** and answers nothing until that is done: seconds, or minutes on a very large database. It needs free disk space about the size of the database. See [Old prices](docs/backups.md#old-prices).
- **Backups leave out cached cards you don't use**, so they are smaller. They are looked up again when you search for them.
- **Decks, Dashboard and Settings fit phones.** Decks show as cards there, no amount or button is cut off, and text and buttons are larger.
- **The Dashboard's charts are lighter**, and can be read by touch, with the arrow keys and by screen readers.

### Fixed
- **Going through a box quickly no longer breaks the page.** Holding an arrow key, or scrolling fast, in a box or its map could end in an error (React #185) instead of the next card.
- **Lists are read more kindly.** A Magic card with two names is found without its set (`1 Fire // Ice`), so are the lines One Piece and Gundam deck builders write (`4xOP01-025`), and TCGplayer's own `4 Lightning Bolt [M10] 146` keeps its set. A foil column marked with an x or a yes counts as foil. When Scryfall can't be reached, a list says so, where it said there was no such card.
- **The page behind a dialog is blurred again**, and so are panels. Builds left the blur out; only the development server showed it.
- **Scryfall's display words no longer break a Magic search.** With `order:cmc`, `unique:art`, `prefer:oldest` or another of them in it, Scryfall refused the whole search.
- **Pokémon cards are found by the set code printed on them.** `obf 125` in the search box found nothing, and neither did a deck list copied from Pokémon TCG Live, because those codes were never stored. A deck exported for that program names its sets by them now too.
- **A slab's number finds the right printing.** The lookup only knew cards you had looked up before, so a label could offer the wrong one alone. It asks the card source now, puts the printing the label's year and set point to first, and knows Japanese, Korean and Chinese labels.
- **An ex, an illustration rare or a secret rare goes in as Holofoil** when you don't say which finish. Those not in the price list yet went in as Normal, and so did cards only Cardmarket has a price for.
- **A stack whose copies can't be read says so** in the card's popup, which showed a spinner that never ended.
- **Linking cards to a sealed product can be undone.** Its price is split across the cards, which replaces what each was recorded as costing, and nothing kept the old amounts. The toast now has Undo, which also puts back the cards and boxes linked before, and the change is in each card's history.
- **Moving several cards out of a container that sorts itself closes the gaps they leave**, as moving one always did, and Undo puts them back in order. Custom binders keep each card in its pocket.
- **Cards that share a collector number are counted separately in a set** ([#222](https://github.com/thenotoriousJeremy/bindarr/issues/222)). In sets such as Prize Pack Series, owning one card marked every other card with its number as owned. The set page, its − button, wishlist marks and the Dashboard's progress now go by the card.
- **Pokémon sets without pictures get them from TCGplayer** ([#218](https://github.com/thenotoriousJeremy/bindarr/issues/218)): Celebrations: Classic Collection, Shining Fates' Shiny Vault and others TCGdex has no images for. Cards already saved get theirs at the next daily price update, or when you search for them. A failed picture upload now says why.
- **Riftbound deck imports find cards whose names are written with a comma** ([#211](https://github.com/thenotoriousJeremy/bindarr/issues/211)): "Name, Title" in a list now matches the catalogue's "Name - Title".
- **The Collection search box has its own row on phones** ([#224](https://github.com/thenotoriousJeremy/bindarr/issues/224)), with the sort and Filters under it, in Cards and in Sealed.
- **Net Worth's change comes from the same prices as the chart under it.** It said there was not enough history above a chart full of it, never counted Magic cards, and the chart ended on a different amount than Net Worth.
- **Sealed and Storage's Unsorted list show your currency.** They wrote a dollar sign before every amount. TCGplayer's values are converted, and splitting a box's cost by card value no longer counts euros as dollars.
- **A card moved to another page of a binder never lands in a taken pocket**; a full page says so. A Toploader Binder in Custom order no longer renumbers its pockets after an add, and fixed slots no longer pull back a card placed by hand.
- **Editing a card into a container that refuses it leaves it where it was**, instead of dropping it into Unsorted without a word.
- **A bulk move or sealed link with an invalid target is refused**, instead of unfiling or unlinking the whole selection; an unknown language is refused when editing a card.
- **Failures are no longer silent** when a container's number of pages or page size can't be changed, or a deck is gone or can't be deleted. Some errors that always showed in English can now be translated.
- **The container's menu, Select and Arrange stay on the screen of a phone**, and a binder's page buttons no longer wrap or slide off its edge.
- **Deleting selected cards no longer says it can't be undone** in the ten languages besides English. The cards wait in the Trash for 30 days there too.
- **Japanese and Korean labels break between words** instead of in the middle of one.
- **Adding a sealed purchase on a phone shows the Search button**, which was outside the dialog.
- **A sealed purchase starts with today's date in the evening too**, not tomorrow's.
- **The new-deck form scrolls with one scrollbar**, not two side by side.
- **A card's condition is no longer cut off when you pick cards for a trade.**
- **The current step of a new container can be read in the light theme.**
- **The public demo opens on the sample collection** instead of the setup wizard, and its Lists and Admin tabs no longer crash.

### For developers
- Every delete answers `trash_batch`, for `POST /api/collection/trash/:batch/restore`. `GET /api/collection/trash` lists what isn't a copy under `items`. `POST /api/locations/:id/shrink` cuts a container's last pages in one go, in place of `shrink-preview`; `POST /api/locations/:id/resort/undo` takes a re-sort back.
- Every request handler ends the same way (`utils/route.js`), the eight price updaters share their steps (`utils/priceSweeps.js`), and database setup, the card update, bulk edits, Storage and Settings are split into named parts.
- Lint refuses a bare `fetch` in new frontend code; load through `utils/request.js`.
- One copy of each shared table: the `.js` twins beside the `.json` files are gone, and so is Recharts. Three unused maintenance scripts and `PUT /compartments/:id/filters` are removed.

## [1.10.4] - 2026-12-01

### Added
- **Change some copies of a stack.** A stacked card's popup lists the copies inside it, grouped by finish, condition, language, grade and container, each group with − and +, **Edit these**, **Split** and **Sell**. To make one of four copies foil: Split, 1, set the printing to Foil. **Edit all N copies** edits the whole stack, and fields where the copies differ show **Mixed** and stay as they are unless changed. On a stack, For trade is a count with − and +, and Delete and Sell ask whether to take one copy or all of them (`POST /api/collection/edit` with `entry_ids`, `changes` and an optional `count`).
- **Edit many copies at once.** **Edit…** in the selection bar (and in Storage's) changes any field on the selected copies: condition, finish, language, price paid, value, notes, for trade, favorite, the new flags, date added, container, tags, grading, or another printing of the same card. It says how many copies will change and which will be skipped, such as a finish a game doesn't have. A tap selects a whole stack, − and + select fewer or more of it, and **Select spares** picks the copies past a playset of each card.
- **Undo for every edit, and each copy's history.** Single and bulk edits alike can be undone from their toast; a field changed again since is left alone. A card's popup lists its history under **History** (`GET /api/collection/:id/history`, `POST /api/collection/history/:batch/undo`).
- **Tags.** Create, rename, recolour and delete tags under **Tags**, and tag copies from a card's popup or with Edit…. A shared tag gets its own public link listing just its cards (`/api/tags`; `?list=tag&tag=` on a share link).
- **A table view and saved views.** The collection can be shown as a table with the columns you choose, sorted by any of them, with finish, condition, language, quantity and price paid edited in place. The screen remembers its search, filters, sort and view, and **Save view…** names one, kept on the server for all your devices (`/api/views`).
- **More ways to find cards.** Filters for tags, flags, price paid, gain, date added, decks and copy counts; sorts by condition, price paid and gain; and search terms in every game: `cond>=lp`, `finish:foil`, `is:trade`, `is:graded`, `qty>=4`, `paid>5`, `gain>10`, `note:`, `tag:`, `box:`, `added<30d` and more. The syntax help lists them.
- **Signed, altered, misprint and proxy copies, and Magic's etched foils.** Each copy can carry those marks; a proxy is worth nothing. Etched is a finish of its own, priced from Scryfall's etched price.
- **Several finishes in one add.** Search & Add and the scanner's add drawer have − and + for each finish the game has, so 2 Normal and 1 Reverse Holofoil go in with one press, and Search & Add's toast has Undo. Rapid add takes a finish letter and a count: `123f`, `123e` (Magic), `123h`, `123r`, `123p` (Pokémon), `123x3` or `3x123`.
- **Tick cards off a set's checklist.** Under Collection → Browse, every card of a set (and every finish, with Count every printing on) has − and +; − sends a copy to the trash with Undo. The selection bar adds the selected cards, or **Add all missing** every card or printing you don't have (`POST /api/set-completion/remove`).
- **"Got it" on lists.** A list item's Got it adds the copies still wanted, in its language and minimum condition; a wishlist card you now have enough of leaves the list (`POST /api/lists/:id/items/:itemId/acquire`).
- **Record sales and see realized gains.** **Sell** in a card's popup, the selection bar and Storage, or **Sale** under Trades & Gifts → New, records copies sold with an optional buyer and either one total, split across the copies by what each is worth, or a price for each. The copies leave the collection, with Undo. The Dashboard shows the gain your sales made beside the one still on paper (`transaction_type: 'sale'` on `POST /api/transfers/external`; `summary.realized` in `/api/stats`; `realizedGain`, `proceeds` and `soldCount` in `/api/stats/networth`).
- **Settings → Valuation.** Turn condition-adjusted values and the default price paid on or off, and set how much each condition takes off the Near Mint price.
- **Imports show a preview first.** Before anything is written, an import lists what it will add and what it will leave out and why (no matching card, a slab whose cert you already have, a finish the game lacks), and asks which card an ambiguous row means. The rows left out can be downloaded as a CSV to fix, and the toast undoes the whole import (`preview: true` and `choices` on `POST /api/import`; `batch_id` in the answer).
- **Import any CSV.** A CSV Bindarr doesn't recognise asks which column is which, and any CSV can be remapped. Newly recognised: Moxfield, Archidekt, Deckbox, CardSphere, DeckStats, TappedOut and Dreamborn.ink (Lorcana), plus TCG Collector picked by hand, each with its own words for conditions, languages and finishes; semicolon- and tab-separated files are read too (`preset`, `mapping` and `game` on `POST /api/import`).
- **Bindarr's own CSV and JSON carry everything about a copy** (notes, for trade, favorite, grading and cert number, your value, the signed/altered/misprint/proxy marks, etched, tags) and import back the same. A slab already in the collection is reported, not added twice.
- **Deck sideboards** ([#200](https://github.com/thenotoriousJeremy/bindarr/issues/200)). A Magic, Yu-Gi-Oh!, Star Wars: Unlimited or Riftbound deck has a Sideboard under its main list. Move one copy across with the arrow beside it, or add a card straight to it, and the count shows "60 + 15". Deck Health warns when it is over its format's limit (15 in Magic constructed and Yu-Gi-Oh!, 10 in SWU Premier and Riftbound Constructed; a Commander or Brawl deck's sideboard holds only its companion), and the totals and charts count the main deck. Checkout, the missing list and Add to collection include the sideboard. Imports read `Sideboard`, `//SIDEBOARD`, `[SIDEBOARD]`, `SIDEBOARD:` and `SB:` lines, Archidekt's tags, and MTG Arena's `Deck`/`Commander`/`Companion` headings; precons keep their sideboard; exports write it as its own section (`board` on `POST /api/decks/:id/cards`, `POST /api/decks/:id/cards/:card_id/move`).
- **PokeInvest sold prices** ([#205](https://github.com/thenotoriousJeremy/bindarr/issues/205)). **Settings → API Keys** gains a PokeInvest key and a choice of where graded and sold prices come from; PokemonPriceTracker stays the default. With PokeInvest, **Fetch graded price** values a slab at the median of its recent sales at that grader and grade (half grades included), and **Fetch sold price** values an ungraded Pokémon copy at the median for its condition. Each press is one lookup by TCGplayer product id on your own key (free: 1,000 calls a month); nothing runs in the background, and prices are converted to the card's currency. The card's popup now names and links the service a fetched value came from.
- **Import a list of card names** ([#193](https://github.com/thenotoriousJeremy/bindarr/issues/193)). A `.txt` such as `1 Sol Ring` or `4 Lightning Bolt (LEA)`, or a CSV with only a name column, imports now. A Magic card gets its usual printing, in one Scryfall request per 75 names, and the preview says how many copies got a printing chosen for them; another game's name offers its printings to pick from. The preview's **Cards from** reads a list as another game's.
- **Export for another app.** Settings writes Moxfield, Archidekt, Deckbox and ManaBox (Magic cards), TCGplayer and Dragon Shield import files, with identical copies on one line and tradelist counts where the app has them (`?ecosystem=` on `GET /api/export`).

### Changed
- **Copies are valued by condition.** A played copy now counts at a share of its finish's Near Mint price (Lightly Played 85%, Moderately Played 75%, Heavily Played 60%, Damaged 40%), a proxy at nothing, so totals fall for collections with played copies. A value set on a copy, and a slab's price, stand as before. Collection rows' `price_trend` is now the copy's value; `market_price` is the unadjusted price. Settings → Valuation turns it off.
- **A card added without a price paid gets that day's value**, so its gain starts at zero instead of counting its whole value. Rapid and bulk adds no longer record 0, and the scanner's auto-add no longer records the Near Mint price whatever the condition. Copies opened from a sealed unit keep the unit's cost split. Settings → Valuation turns it off.
- **Honest stack tiles.** A stack that mixes finishes or conditions says so (+1 FOIL, Mix) and is drawn as most of its copies; slabs never share a stack with raw copies. Magic and the other non-Pokémon games label their foil FOIL.
- **Each game offers only its own finishes**, and the server refuses a finish a game doesn't have (`printing_not_in_game`).
- **Changing a copy's printing, language, favorite mark or date added re-sorts its container.**
- **An outside deal that gives part of an entry splits it first**, so the deal names the copies that left.
- **Imported copies without a price paid get that day's value**, as added ones do; Bindarr's own files keep a blank price blank. "Etched" in ManaBox, Dragon Shield, Moxfield and Archidekt files (and `*E*` in decklists) imports as Etched instead of Foil, and Dragon Shield's "Date Bought" becomes the date added.
- **Bindarr's CSV columns.** Purchase Price is blank when none was recorded, Market Price is the finish's market price, and the copy's own value moved to a new Copy Value column. The ManaBox, Dragon Shield and TCGplayer exports use those apps' current headers and condition words, and an unknown export layout is refused (400) instead of falling back to Bindarr's.
- **The first start rebuilds the deck table** to make room for sideboards; every card already in a deck stays in its main deck. `GET /api/decks`' `total_cards` and `total_card_types` now count the main deck only, beside a new `side_cards`.
- **Rows of 0 copies no longer count toward an import's 5,000-row limit**, so a whole-catalogue export such as Dreamborn's fits.

### Fixed
- **Tabs show what changed in another tab without a reload.** A change a view made without telling the others (opening a pack in Sealed, say) is now picked up when you switch tabs, so the tab you switch to refetches instead of showing what it loaded before. Collection's list of opened sealed units, an expanded Sealed purchase and its open panel, the Trades inventories, and Settings' share containers now refetch on such a change too. Reloading also lost your filters and sort, and is no longer needed. Thanks [@sargonas](https://github.com/sargonas) ([#204](https://github.com/thenotoriousJeremy/bindarr/pull/204)).
- **The dashboard failed to load in Safari on the HTTPS port** ([#201](https://github.com/thenotoriousJeremy/bindarr/issues/201)), with "FetchEvent.respondWith received an error: TypeError: Load failed". Safari let the page register its offline service worker over the self-signed certificate, then sent the worker's requests without the exception the person had accepted, so they all failed. The built-in self-signed port now serves no worker, and retires one registered there before. With your own certificate, or behind a reverse proxy, offline mode works as before.
- **Editing a stacked card changed only one copy.** Setting Foil, or marking For Trade, from the popup of a ×4 stack changed 1 of the 4.
- **TCGplayer and Dragon Shield exports wrote Reverse Holofoil and 1st Edition copies as Normal.**
- **Downloads were named `pokedexrr_collection_*`**; they are `bindarr_collection_*`.
- **Collection imports of decklist text skipped MTGO's `SB:` lines and counted an MTG Arena companion twice.**
- **CSV imports broke on a quoted cell holding a line break or `""`**, and dropped short rows. The reader now follows RFC 4180 and pads short rows.

## [1.10.3] - 2026-11-24

### Added
- **Change when a card was added.** A card's edit form now has a **Date Added** field, and the collection's selection bar sets one date and time on every selected copy (`added_at` on `PUT /api/collection/:id`; bulk action `added_at`). It suits a collection entered long after the cards were bought, or a large import stamped with the day it ran. Dates are entered on your own clock and stored in UTC, a date in the future is refused, and a container sorted by date added re-sorts around the change. Thanks [@sargonas](https://github.com/sargonas) ([#196](https://github.com/thenotoriousJeremy/bindarr/pull/196)).
- **Imports keep the date added.** A file that says when each copy was added keeps those dates, instead of every copy being dated the day of the import. That includes Bindarr's own CSV and JSON exports, so an export imported back keeps them too; a third-party CSV can supply a "Date Added" column. A missing date, or one that isn't a real date or is in the future, gets the import's date, and the import summary counts the bad ones.

### Fixed
- **The iOS app builds again.** Microsoft removed the Swift package of ONNX Runtime, which the live scanner's on-device card detection runs on, from GitHub, along with the server that hosted its files, so 1.10.2 shipped without an iOS build. The app now uses the same ONNX Runtime 1.24.2, taken unchanged from Microsoft's NuGet package and hosted on this project's own release with a pinned checksum, through a small C layer of its own in place of Microsoft's Objective-C one ([#197](https://github.com/thenotoriousJeremy/bindarr/pull/197)).

## [1.10.2] - 2026-11-23

### Added
- **Import a list from Add Cards.** A **Have a list?** row under Scan / Search / Graded Slab offers **Import a file** (a CSV, or a `.txt` decklist with set codes and numbers such as ManaBox, Moxfield or Arena export) and **Import a precon**, the same imports Settings has. A full backup is still restored from Settings ([#193](https://github.com/thenotoriousJeremy/bindarr/issues/193)).
- **Precons in Search & Add.** A Magic search also looks through the preconstructed decks and Secret Lair drops: those whose name or set matches ("Lorehold", set "C21") are listed above the card results, and one click opens the deck to add to your collection, build as a deck, or both.
- **Unraid template.** `unraid/bindarr.xml` sets up the ports, the data folder and the environment variables; [docs/install.md](docs/install.md#unraid) explains using it.

### Changed
- **Dependency updates**, among them axios 1.21.1, which takes in a follow-redirects fix for a credential leak on redirects (CVE-2026-116689), and Capacitor 8.6.2 for the phone apps.

### Documentation
- **A new README hero image** showing the app on three phones.

## [1.10.1] - 2026-11-17

### Fixed
- **A slow RiftCodex no longer fails Riftbound's card download.** It takes 8–11 seconds to answer a page, and the 20-second limit failed whole downloads; each page now gets a minute and up to three tries.
- **A weekly scan-catalog run in which only one game builds publishes that game.** It published nothing, which kept Gundam's first catalog off the release.

### Documentation
- **A shorter README.** It is now a landing page: what Bindarr does, a Docker quick start, and links. Install, configuration, scanning, card data and prices, everyday use and backups each have a page under [`docs/`](docs/), rewritten to about half the words and brought up to date with 1.10.

## [1.10.0] - 2026-11-16

### Added
- **Trades and gifts between members.** Under Add/Remove Cards → **Trades & Gifts**, offer cards or sealed units to another member as a gift or a trade, see what they marked for trade, and accept, decline, counter or cancel offers. The other side never sees what you paid, and a copy changed or put in a checked-out deck after the offer can no longer be accepted until the offer is renewed. Trading is opt-in: Settings → **Let other members send me trade offers**; a member who has not turned it on is not listed. Trades made before Bindarr can be recorded and confirmed by the other member, and deals with people outside Bindarr can be recorded too, which moves the cards in or out of your collection (cards given away go to the trash for 30 days). Received cards show where they came from. Trades with other members need a server; outside deals also work on a phone without one. Thanks [@shadow431](https://github.com/shadow431) ([#107](https://github.com/thenotoriousJeremy/bindarr/issues/107), [#169](https://github.com/thenotoriousJeremy/bindarr/pull/169)).
- **Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood and Star Wars: Unlimited.** Search, collect, price, sort, build decks and scan all five. Their cards, sets and TCGplayer prices come from TCGplayer's catalogue through the project's TCGCSV mirror, so a card's id is its TCGplayer product, product links are exact, and every finish is priced (Yu-Gi-Oh! copies are Unlimited or 1st Edition, the others Nonfoil or Foil). All five start switched off: turn on the ones you collect in the setup wizard or Settings → Preferences, and nothing for a game is downloaded until someone on the install opens it. On a phone without a server, a game's card list downloads in the background the first time it is opened, and until it is in, a search says so instead of finding nothing. Decks get each game's size and copy limits.
- **Gundam Card Game** ([#60](https://github.com/thenotoriousJeremy/bindarr/issues/60)). Search, collect, price, sort and build decks, from TCGplayer's catalogue like the five games above, and switched off until you turn it on. Decks follow its rules: a main deck of exactly 50 cards with at most four of a card number (many different Units are all called Gundam), and the 10-card resource deck in the same list, outside both counts. Bindarr's weekly scan catalogs include it, and an install can also build its own under Admin → Catalogs.
- **Bindarr's own scan catalogs, updated every week.** Admin → Catalogs → Bindarr's catalogs downloads a ready-to-scan catalog for any scanned game: Magic, Pokémon (English and Japanese), Lorcana, Riftbound and the six new games. They are built weekly by this repository's CI from every card's artwork and published as a GitHub release, so no install has to download a game's worth of images to scan it. After the first download only the week's new cards come down, usually a few hundred kilobytes, checked once a day; every segment is checked against its SHA-256. Rows are Bindarr card ids, so a match always names a card, whether the install has cached it or not; the Pokémon catalogs use TCGdex's ids, so they are offered only to installs that take Pokémon cards from TCGdex, and one already installed switches off while the install uses another provider. A set that fails to download during a weekly build keeps its cards in the catalog instead of disappearing from every install's scanner. Phones running on their own download the same catalogs; a phone with none installed asks GitHub for nothing until its scanning setup is opened. `CATALOG_AUTO_UPDATE=0` stops the daily check, `CATALOG_RELEASE_URL` points it at a mirror, and `CATALOG_RELEASE_URL=off` turns the downloads off.
- **Pokémon cards TCGdex does not have.** About 6,000 English cards TCGplayer sells (World Championship decks, Prize Pack, League promos, Battle Academy, trainer kits, Base Set Shadowless) and the Japanese sets TCGdex lists without cards (it serves 28 of 204) now come from TCGplayer's catalogue, with TCGplayer prices: they can be searched, collected and scanned. TCGdex cards with no artwork borrow TCGplayer's picture. Which sets TCGdex lacks is worked out weekly with the catalogs, so an install reads one small file and its own TCGCSV cache rather than asking TCGdex. Once TCGdex serves one of those sets itself, its TCGplayer copies are removed, except any card a collection, deck, list, sealed product or trade refers to; a day on which TCGplayer's data for a set is missing changes nothing. Installs using TCGdex only.
- **More of the model author's scan catalogs.** Where Bindarr's own list cannot be reached, Admin → Catalogs offers the model author's dated catalogs for Lorcana and the five new games next to Magic and Pokémon, and phones can download them too. Every model and catalog download is pinned to a revision and checked against its SHA-256.

### Security
- **A new server can only be claimed with its setup code.** While no account exists, the server prints a one-time code to its log (`docker logs bindarr 2>&1 | grep SETUP`), and creating the owner account asks for it, in the browser and on a first SSO sign-in. A browser connecting straight to the server on the same machine doesn't need it; through Docker's port mapping or a reverse proxy it is always asked for. `SETUP_CODE` sets your own.
- **API keys are stored hashed and shown once.** Existing keys are converted at the first start and keep working. Settings shows that a key is set, with Replace and Revoke; a lost key is replaced rather than read back.
- **`TRUST_PROXY=true` now means one proxy hop.** It made Bindarr believe whatever address a client put in `X-Forwarded-For`, so anyone could get around the login rate limit. Give the number of proxies in front of Bindarr instead; the log warns when `true` is set.
- **Sign-in is harder to attack.** Password checks no longer hold up other requests, an unknown username takes as long to refuse as a wrong password, a password change allows ten wrong current passwords per 15 minutes, and limits on signed-in requests count per account, so a household behind one router no longer shares one budget.
- **Sealed sharing stays inside each account.** Another member's recipe no longer adds cards to your box when you open it unless your purchase was recorded with it, and a member's backup restore can no longer put sealed units into other accounts or delete purchases that others have claimed units from. A member's restore is limited in size and counted against the hourly limit before the file is read.
- **Smaller hardening.** Public share links are rate-limited; CSV exports neutralise cells a spreadsheet would run as formulas; one slow notification webhook can no longer hold up everyone's notifications, and the private-address guard no longer reveals internal DNS answers; SSO keeps its PKCE verifier out of the login state and checks the user-info subject; binder-art uploads check the quota before decoding; scan models download from one pinned release and must match its SHA-256, on a server and on a phone, including a phone whose WebView has no WebCrypto (it used to skip the check there), and the catalog index and manifests a phone reads are size-limited; the content security policy no longer allows Google Fonts, which have been self-hosted since 1.9.0.

### Fixed
- **Logging out no longer leaves a blank page**, and neither does an expired session or a failed SSO sign-in.
- **Catalog builds no longer wipe Pokémon card data.** Building or updating a scan catalog reset rarity, types, prices and TCGplayer links on cards you own until each was looked up again, and a search or add could replace a TCGplayer price with TCGdex's.
- **Stopping a catalog rebuild no longer shrinks the catalog.** A rebuild stopped part way, including by `docker stop`, kept only the cards it had reached, so the rest could no longer be scanned.
- **The weekly catalog update settles.** It rebuilt the first game's catalog every week, never reached the other games, and turned a catalog built from a few sets into a whole-game build. Every catalog that is behind is now updated in turn, the one built longest ago first, with only the sets it is missing; each catalog keeps its scope; a set announced before its cards are published is retried for a few weeks instead of dropped at the first empty answer; and a set that fills in after it was first downloaded (published in parts, or cards cached since that the catalog lacks) is fetched again. Locally built Magic catalogs include card backs, and nested Magic sets (Commander tokens, art series, promos two levels under their release, about 1,000 cards) are fetched.
- **Filing cards is fast and puts them where they belong.** Re-sorting a container is about 150 times faster (1,000 cards: 27 s to 0.2 s) and no longer holds up the server. "File all" files overflow under the right container and never puts two cards in one pocket; stacking containers keep stacks together and no longer report themselves full with pockets free; Custom-order binders keep their gaps; adding several copies or raising a quantity respects capacity and says how many copies went to Unsorted; a bulk move into a container whose rules refuse some cards leaves those where they were and says so.
- **One wishlist.** The hearts added cards to the Lists feature's Wishlist, while Collection → Wishlist, the public wishlist link, the set view's marker and price alerts read an older wishlist kept among your collection's cards, so a hearted card showed up in none of them. They all use the Wishlist now, and the cards on the old one move onto it at the first start. Cards on a wishlist are priced again by every price update, so their alerts keep working. An app older than this release that moves cards to the wishlist puts them on it and sends the copies to the trash, where they can be restored for 30 days.
- **The dashboard counts only what you own.** Wishlist cards were counted in the collection's value and could top "most valuable". Admin → Users, the metrics panel and Prometheus no longer add dollars and euros together.
- **Prices.** TCGdex cards take every price from one source, so a card no longer mixes dollars and euros; the price chart no longer draws euro averages beside a dollar trend; a fetched graded value is stored in the card's currency; a price update in which every request failed now sends the failure notification and retries within the hour; a TCGdex hiccup no longer blanks set release dates; splitting a purchase price never gives a card a negative cost.
- **New Pokémon sets appear within a day**, and Browse names the sets TCGplayer lists before TCGdex has published them (#170).
- **Riftbound sets RiftCodex hasn't added yet** ([#181](https://github.com/thenotoriousJeremy/bindarr/issues/181)). Radiance, the K/DA Couture Collection, the T1 and 2025 Worlds bundles and Secret Garden now come from TCGplayer's catalogue, with TCGplayer's names, numbers, rarities, card types, domains, pictures and prices, until RiftCodex lists them: they can be searched, browsed, completed, collected, priced, put in decks and scanned, on a server and on a phone. Their cards get the ids RiftCodex will give them, so when RiftCodex adds a set its cards take over without anything in a collection, deck, list or trade changing. Riftbound's TCGplayer data is kept current once Riftbound is used, not only once a card is owned.
- **The deck builder** ([#184](https://github.com/thenotoriousJeremy/bindarr/issues/184)). A Magic list's tokens and emblems are listed under **Tokens**, outside the deck's card count, copy limits, colour identity, charts and sample hands, instead of as creatures. The grid view's copy count sits under the card instead of over its mana cost. A "+" that cannot add another copy (you own no more, or the format's limit is reached) says why instead of doing nothing. The list view shows each card's mana value (its cost, in the other games), and group headings are real plurals ("Sorceries").
- **The setup wizard keeps its promises.** Closing it reopens it at the next login, on any device, on the step you left; Admin → Run Setup Wizard no longer opens a second wizard over the first when you save keys, and a closed wizard no longer comes back when a key is saved in Settings; keys typed on the keys step are saved when you move on, skip or close instead of being dropped; the pokemontcg.io key only appears on installs that still use pokemontcg.io; the tour no longer promises a paste-a-list import and now covers Browse, Lists and Sealed; disabled buttons look disabled in every theme.
- **Scanning prefers the printing you own** when reprints share the same artwork, and asks you to choose when it can't tell.
- **Bindarr on a phone without a server.** Several of these date from 1.9.0: Undo and Trash work and old trash is cleared; the launch upkeep runs again, so sets and prices refresh (it stopped at its first step); a background job can no longer undo or duplicate a save; price updates, set-list refreshes and the background refreshes a search starts no longer write in the middle of something you are saving, and no longer hold the app up while they download; scan data downloads are checked and kept out of phone backups, which they had filled; full-backup exports are written in pieces; contributed card art shows in the app; the camera is released when the app goes to the background; corners that make no card are matched as the whole frame, as on a server; a phone that can't run the scanner says so instead of offering downloads.
- **Open tabs stay current.** Imports, restores, precon imports and deck changes refresh the other tabs, hidden tabs no longer reload on every add, and notes save while you type.
- **Storage opens faster on big collections.** It reads Unsorted and the open container instead of the whole collection: on 20,000 copies, about 2–4 MB instead of 45 MB.
- **Restoring a backup no longer breaks shared sealed recipes.** Since recipes are shared across the server (1.9.0), restoring an account deleted the recipes it had made, including ones other accounts' purchases follow, and a file holding a recipe another account already has failed with an error. A restore now matches the file's recipes to the server's by product and only adds the ones the server lacks; the backup also carries recipes your purchases follow when another member made them.
- **Smaller fixes.** A deck's missing-cards list matches the deck page; adding many cards to a list is one request; the Decks page is readable in the light theme; dialogs sit above the phone's tab bar; creating a deck from a decklist is all or nothing; the sealed-recipe upgrade can no longer stop a server from starting; card-art uploads up to 8 MB work; admin backup downloads work when the database sits under a hidden folder; a settings save is checked in full before anything is written; every new account gets the starter binder and box, and an owner who removed theirs no longer gets them back at every restart; Riftbound sealed products can be recorded.
- **pokemontcg.io cards were embedded from their 245px thumbnail**; they now use the full-size image, as TCGdex and Lorcana cards already did.

### Changed
- **Navigation.** Tabs you unpin move to a **More** menu instead of disappearing, and Settings and Admin are in the header.
- **On a phone without a server,** requests take turns with background jobs, so a slow card search can briefly delay another screen, and Pokémon TCGplayer prices update at most weekly.
- **While a server starts,** API requests get a 503 with `Retry-After` until its database is ready.
- **Docker.** The image is about 350 MB smaller, can run as a non-root user (`--user`), and its healthcheck follows `PORT`.
- **Sorting.** Super Rare ranks above Rare, and Lorcana's and Riftbound's top rarities rank correctly; "newest first" containers file new cards first.
- **Translations.** The deck, storage and bulk-action screens are translatable; 70 unused keys were removed.
- **Development.** The end-to-end tests never contact the network; releases wait for the tests; third-party CI actions are pinned to exact commits; the weekly scan-catalog builds run without write access, and only the short job that publishes them can change the release; the database module is split into connection, schema and migrations, and the scan preprocessing has one copy for the server, the browser and the phone.
- **TCGdex is the default Pokémon source everywhere.** pokemontcg.io, which shuts down on 1 March 2027, is no longer what a missing or unrecognised setting falls back to, and it is no longer offered to installs that are not already on it. Installs still pinned to it keep it until they run the migration in Admin.
- **Card art and price data download far less.** TCGdex images are WebP instead of PNG (about a third of the bytes in card grids, a quarter for scan catalogs, with no re-download of an existing catalog). The daily TCGCSV sync reads the mirror's per-category bundles: a few requests a day instead of over a thousand, skipping anything unchanged. A whole-game English Magic catalog build reads Scryfall's bulk file instead of ~950 searches.
- **Catalog builds embed on worker threads**, so a build no longer stalls the server for hours, and finishes several times sooner on a multi-core machine.

### Documentation
- PRIVACY.md lists every service Bindarr contacts and what each receives. README and `.env.example` explain the setup code and document the variables that were missing. SECURITY.md, a contributing guide and pull request and issue templates were added.

## [1.9.0] - 2026-11-09

### Added
- **"Duplicates Only" collection filter** (#164). A checkbox next to Favorites Only shows just the cards you own more than one copy of. Copies are counted across the whole collection and grouped the way the tiles stack, so with Split by Condition or Split by Holo/Printing on, one Near Mint and one Lightly Played copy (or a foil and a non-foil) are not duplicates. Thanks [@danielnisbet](https://github.com/danielnisbet) for the request.
- **Share sealed product with the other accounts on your server.** A purchase (or several at once) can be marked available to all users: they see it and its unopened units, and the first person to open a unit claims it, and its contents go into their collection. Claimed units drop out of the buyer's view unless **Show items claimed by other users** is on, which also says who claimed them. Sealed product has a new image-forward gallery view with a details modal and multi-select, next to the list view. Thanks [@shadow431](https://github.com/shadow431) ([#168](https://github.com/thenotoriousJeremy/bindarr/pull/168)).
- **Sealed recipes are shared across the server.** One recipe per product serves every account, so an ETB or a league battle deck only needs defining once, and a product's cards-per-unit total lives on its recipe instead of on each purchase. Anyone can create a recipe or apply someone else's; only its creator or an admin can change or delete it. Thanks [@shadow431](https://github.com/shadow431) ([#168](https://github.com/thenotoriousJeremy/bindarr/pull/168)).
- **Instance metrics, off by default.** `METRICS_ENABLED=true` adds a Metrics panel to Admin (collection totals per user, API request and provider call counts and timings); `PROMETHEUS_METRICS_ENABLED=true` serves the same at `/metrics` on its own port (`PROMETHEUS_PORT`, default 9100). Set `PROMETHEUS_METRICS_TOKEN` to require a bearer token there: the endpoint includes usernames and per-user collection values. Thanks [@shadow431](https://github.com/shadow431) ([#166](https://github.com/thenotoriousJeremy/bindarr/pull/166)).
- **Browse and wishlist cards with one tap.** Every card in Browse (a set's full card list), in search results and in the card inspector has a heart: tap it and the card goes on your **Wishlist**, which is created automatically the first time, so nothing needs setting up. Tap again to take it off. **Select** in Browse picks several cards, or every missing one, and adds them to the Wishlist or any other list in one go; search results have the same button in their select bar. The Wishlist is listed first under Collection → Lists, with how many of its cards you own and what the rest cost. Wishlisted Pokémon and Riftbound cards now count toward the TCGCSV sync, so their prices are fetched even when you own none of them yet.
- **Choose which tabs the navigation bar shows.** Settings → Preferences → Navigation bar. Dashboard, Collection and Settings are always shown; the choice is saved on your account, so it follows you to every device.
- **Full backup and restore.** Settings → Collection Backup → "Export full backup" saves everything an account owns — storage and each copy's place in it, decks, lists, notes, sealed product, and the card data and price history behind them — and "Import Backup" restores it, replacing the account's current contents. It works on any Bindarr, so it is also how a collection moves between servers, or from a phone running on its own to a server.
- **Run Bindarr on a phone with no server.** The Android and iOS apps' sign-in screen now offers **This device** next to **My server**. Bindarr then runs inside the app with your collection in a SQLite database on the phone, and there is no account to create. Search, collection, storage, decks, notes, stats and price updates all work. The internet is used only to reach the card databases. Magic and Pokémon cards can be scanned on the phone after a one-time download of the scan models and that game's published catalog, which the app offers on the Scan tab; the phone embeds the photo itself and the matching is the server's own code. Share links, other accounts, server backups and scanning Lorcana cards still need a server, and the app says so where they would appear. The data-source settings (Pokémon provider, Magic price source, refresh interval) move into Settings. Exports from the phone import into a server if you set one up later. See [MOBILE.md](MOBILE.md#device-mode-no-server).
- **Custom binder artwork and printable inserts** (#104). Open a binder page, choose **Artwork** and upload a JPEG, PNG or WebP (up to 12 MB). Drag, scale and rotate it across one page or the open two-page spread, and tap pockets to switch them between artwork and a card. Empty artwork pockets show their piece of the picture in the binder view and on a shared binder; a filed card still shows as the card. **Print** cuts the artwork pockets into separate inserts at actual size on A4 or US Letter, with cut marks, optional placement labels and a 50 mm calibration line. Insert size (63 × 88 mm by default, 76 × 102 mm for toploader binders) and pocket spacing are set per page. Artwork is never a card: it does not count toward totals, set completion or value. Images are stored under the database directory in `binder-art/` and are not part of the database backup.
- **Box map in Storage.** Under a box's coverflow, every row of the box is drawn as a strip of card colors, with rarities underneath and a tab wherever the box's dividers fall, so where the reds end or the rares sit shows at a glance. Tap or drag a strip to jump straight there; the open row's strip marks what the coverflow is showing, and the arrow keys move along it (Shift+arrow jumps tab to tab). Empty slots are hatched.
- **"All cards" view for containers.** The second view button in Storage shows every card in the container in its real order: a box row by row, broken at each divider and labelled with the slots each section covers, a binder page by page with its empty pockets. "Open row" / "Open page" goes back to that spot, and boxes and binders each remember the view you last used.
- **Sealed product inventory and value tracking.** Record purchases from the TCGplayer catalog or by name, track individual units as sealed or opened, define reusable product contents, and create guaranteed cards or child products when a unit is opened. Link collection cards to the opened unit they came from, and track per-unit market value separately from purchase cost. Catalog-linked products can refresh value from TCGCSV; uncatalogued products can use a manually entered value. Search purchases and filter by game, product type, sealed/opened units, or expansions from the product and its contents. New recipes also attach matching existing purchases, and opening an older unit can recover its matching recipe. Market value and the sealed catalog read only the local TCGCSV cache; Magic (category 1) and Lorcana (71) sealed pricing is off by default: an admin turns it on under **Admin → Instance Settings → Track Magic and Lorcana sealed product prices**, and only then does the daily sync also cover those categories, keeping only their sealed products and those products' prices.

### Changed
- **TCGplayer prices now come from the project's own TCGCSV mirror, not tcgcsv.com** (#102). Every install syncing from TCGCSV separately added up until TCGCSV blocked Bindarr's User-Agent, and its maintainer asked for one shared copy. A scheduled job in this repository now syncs from TCGCSV once a day and publishes the result to the `tcgcsv-mirror` branch, and Bindarr reads from there by default. The mirror carries every category Bindarr syncs: Pokémon (3, 85) and Riftbound (89), plus Lorcana (71) and Magic (1) reduced to sealed product and its prices. `TCGCSV_BASE_URL` still points an install at its own cache. Thanks [@shadow431](https://github.com/shadow431) for working this out with TCGCSV, and to TCGCSV's maintainer for their patience.
- **Browse, Lists and Sealed moved under Collection.** Collection now opens with a Cards | Browse | Lists | Sealed switcher, and the three are no longer separate tabs in the navigation bar (pin any of them back in Settings). Browse is the former Sets view. Links and bookmarks to `/sets/...`, `/lists/...` and `/sealed` still open the same view, now under Collection.
- **TCGCSV data is synced into a persistent local cache.** Bindarr checks TCGCSV's `last-updated.txt` at most once every 24 hours and downloads a new dataset only when its timestamp advances. Cached group, product and price data is reused by the application; sync requests are serialized and spaced by at least 100 ms. A 403 response pauses further TCGCSV requests for 24 hours.
- **The TCGCSV sync is bounded and cannot stall pricing.** Only the Pokémon categories (3 and 85) are synced, and only the fields Bindarr reads are stored (an earlier cache table is slimmed in place on startup). One set answering 404, `success:false` or a non-JSON page is recorded as empty instead of wedging the sync, a dataset unfinished after 24 hours is abandoned, and a failed or paused sync no longer stops the price refresh or the scan product map from using the last complete cache. Each sync logs how many requests it sent.

### Fixed
- **iOS release builds archive again.** The provisioning profile was passed to every target, including the resource bundle of a Swift package that device mode pulled in, which refuses one. It is now scoped to the app target ([#167](https://github.com/thenotoriousJeremy/bindarr/pull/167)).
- **A member's backup restore can no longer plant card data for other accounts.** Card details, price history and product ids are shared by every account on a server, and a restore used to add them straight from the uploaded file, so a member could add made-up cards (any name, any image) that everyone else would then see. Now only an admin's restore takes them from the file. A member's restore looks up each card the server doesn't already have from its card database, and skips anything that names a card no database has. Restores are also rate-limited like imports.
- **Exports work in the mobile apps.** Export CSV/JSON and admin backup downloads did nothing in the app, because its WebView has nowhere to put a browser download. They now open the system share sheet, where the file can be saved to Files or Drive, mailed, or sent to a computer.
- **Mythic and top Lorcana rarities are no longer shown as common.** Magic's Mythic and Lorcana's Legendary, Enchanted, Epic and Iconic cards had a grey "COM" badge and no glow, because the rarity tiers only knew Pokémon's rarity names. They now get the gold top-tier badge and border, labelled MYTHIC, LEG, ENCH, EPIC and ICONIC.
- **Filing and Arrange always show the container's layout.** Starting either while the image grid was open left the grid on screen, hiding the recommended slot, with the view switch hidden as well.

## [1.8.8] - 2026-10-26

### Added
- **Cardmarket (EUR) prices for Magic.** Admin → Instance Settings → "Magic price source" chooses TCGplayer (USD, the default) or Cardmarket (EUR). With EUR, Scryfall's euro price is used first and the dollar price only when a printing has no euro quote; nothing is converted and a row never mixes currencies. Switching re-prices owned and decked cards right away, and price history now records each point's currency so a switch does not draw a fake price move. Thanks [@Knartzpirat](https://github.com/Knartzpirat) ([#93](https://github.com/thenotoriousJeremy/bindarr/issues/93), [#96](https://github.com/thenotoriousJeremy/bindarr/pull/96)).
- **Binder pages match physical pages.** A 12-pocket page now lays out 4 × 3 instead of 3 × 4, and other standard page sizes use their real layouts. Binders also get a "Columns per page" setting (Auto or 1–12) for pages that don't follow the standard layouts. Thanks [@CPBPILOT](https://github.com/CPBPILOT) ([#90](https://github.com/thenotoriousJeremy/bindarr/issues/90), [#99](https://github.com/thenotoriousJeremy/bindarr/pull/99)).
- **Camera lens picker in the scanner.** Phones with several rear lenses get a lens switch button and a "Camera lens" setting; the choice is remembered. By default the scanner avoids macro, ultra-wide and telephoto lenses. Thanks [@Gamerayers](https://github.com/Gamerayers) ([#92](https://github.com/thenotoriousJeremy/bindarr/issues/92), [#100](https://github.com/thenotoriousJeremy/bindarr/pull/100)).
- **"Color" sort in the collection and shared-collection views**, next to "Type" ([#88](https://github.com/thenotoriousJeremy/bindarr/issues/88), [#98](https://github.com/thenotoriousJeremy/bindarr/pull/98)).

### Fixed
- **Single sign-on works in the Android and iOS apps.** The SSO button opened the system browser, which then landed on the web version of Bindarr and the app never signed in. The login now returns to the app through `bindarr://oidc` with a short-lived, single-use code that only the app that started the login can redeem. No change is needed at the identity provider. Thanks [@mconway](https://github.com/mconway) ([#94](https://github.com/thenotoriousJeremy/bindarr/issues/94), [#95](https://github.com/thenotoriousJeremy/bindarr/pull/95)).
- **Sorting Magic cards by type sorts by card type** (Creature, Planeswalker, Instant, Sorcery, Enchantment, Artifact, Battle, Land) instead of by color. Pages already assigned a color keep taking those cards. Color dividers in storage now match where cards are actually filed (a two-color card is Multicolor). Thanks [@bonogo123](https://github.com/bonogo123) ([#88](https://github.com/thenotoriousJeremy/bindarr/issues/88), [#98](https://github.com/thenotoriousJeremy/bindarr/pull/98)).
- **All tabs stay on screen with large system fonts.** The last tab was cut off on the phone's bottom bar, and on the top bar in landscape. The bottom bar now shows icons with the active tab's label on narrow screens, and the top bar steps down only as far as it needs to (hide the greeting, then icons only). Thanks [@Gamerayers](https://github.com/Gamerayers) ([#92](https://github.com/thenotoriousJeremy/bindarr/issues/92), [#100](https://github.com/thenotoriousJeremy/bindarr/pull/100)).
- **The deck builder no longer creeps sideways** as copies of a card are added; long "unavailable copies" warnings truncate instead of widening the page. The same overflow fix applies to the dashboard charts. Thanks [@CojakSilverBack](https://github.com/CojakSilverBack) ([#89](https://github.com/thenotoriousJeremy/bindarr/issues/89), [#97](https://github.com/thenotoriousJeremy/bindarr/pull/97)).

## [1.8.7] - 2026-10-11

### Added
- **Change a card's printing after saving.** The card inspector has a "Change printing" action that lists the other printings of the same card, the same picker the scanner uses, so a copy filed under the wrong set can be corrected without deleting and re-adding it. The copy keeps its location, slot, condition, language, notes and purchase price; the switch is limited to the same game and the same card. Thanks [@mconway](https://github.com/mconway) ([#79](https://github.com/thenotoriousJeremy/bindarr/issues/79), [#83](https://github.com/thenotoriousJeremy/bindarr/pull/83)).
- **Fixed slots by collector number for binders.** A binder can pin each card of a set to its own pocket (card #23 goes in slot 23, gaps left for missing cards), with a configurable start slot per set so two sets can share a binder and an optional maximum number so special treatments go elsewhere. Cards without a fixed slot fill the pages after the reserved range in the binder's normal sort order. Off by default. Thanks [@mheaysman](https://github.com/mheaysman) ([#74](https://github.com/thenotoriousJeremy/bindarr/issues/74), [#86](https://github.com/thenotoriousJeremy/bindarr/pull/86)).
- **Bulk "Set language…"** in the collection view, next to "Set printing…", with the same behavior as changing one card's language ([#73](https://github.com/thenotoriousJeremy/bindarr/issues/73), [#84](https://github.com/thenotoriousJeremy/bindarr/pull/84)).

### Fixed
- **The scanner works in the mobile app again, and is faster everywhere.** The app's detection worker asked its own bundled origin for the corner model instead of your server, so it silently fell back to the slow contour detector and retried the download every frame. The model is now fetched from the server once and cached on the device. The live loop draws the camera frame straight into the model input, is paced by `requestVideoFrameCallback`, and stops re-rendering when nothing changed. The fallback order is single-thread wasm, then the contour detector, then a manual Capture button that lets the server dewarp the frame, and the debug readout names whichever one is running. Non-English scan catalogs now load at startup instead of on the first scan. Thanks [@Doxlike](https://github.com/Doxlike) ([#80](https://github.com/thenotoriousJeremy/bindarr/issues/80), [#87](https://github.com/thenotoriousJeremy/bindarr/pull/87)).
- **CSV and JSON imports look cards up instead of saving placeholders.** Rows were stored as blank "Imported Set" entries with no art and no price, and never resolved later. Each row is now matched by card id, or by set and collector number through the configured provider (Pokémon via the set catalogue, MTG through Scryfall in batches of 75, Lorcana through Lorcast). Common column names such as `Set`, `Number` and `Collector Number` are recognized. Rows that cannot be matched are skipped and listed in the import result. Thanks [@gauntfield](https://github.com/gauntfield) ([#75](https://github.com/thenotoriousJeremy/bindarr/issues/75), [#85](https://github.com/thenotoriousJeremy/bindarr/pull/85)).
- **Non-English Magic cards are no longer valued at $0.** When Scryfall has no price for a localized printing, it takes the English printing's price (same set and collector number) and keeps its own name and art. Switching a card's language back to English now restores the English printing. Thanks [@Trejvic](https://github.com/Trejvic) ([#73](https://github.com/thenotoriousJeremy/bindarr/issues/73), [#84](https://github.com/thenotoriousJeremy/bindarr/pull/84)).
- **OIDC errors name the real cause.** "fetch failed" now carries the underlying code (for example `UNABLE_TO_VERIFY_LEAF_SIGNATURE` or `ECONNREFUSED`) in the log and the error response, with a hint when it is a certificate problem. Thanks [@morgan-pup](https://github.com/morgan-pup) ([#77](https://github.com/thenotoriousJeremy/bindarr/issues/77), [#82](https://github.com/thenotoriousJeremy/bindarr/pull/82)).
- **The Android app trusts user-installed CA certificates**, so a server behind a private root CA no longer fails with "Trust Anchor for certification path not found". Thanks [@morgan-pup](https://github.com/morgan-pup) ([#78](https://github.com/thenotoriousJeremy/bindarr/issues/78), [#81](https://github.com/thenotoriousJeremy/bindarr/pull/81)).
- **The legacy pokemontcg.io price-sweep log line no longer implies a paid key is needed.** Pokémon TCGplayer prices come from TCGCSV, which needs no key ([#75](https://github.com/thenotoriousJeremy/bindarr/issues/75)).

### Documentation
- `NODE_EXTRA_CA_CERTS` for OIDC providers behind a private CA, with a docker-compose example and the `/api/auth/oidc/callback` redirect path (README "SSO with a private CA", `.env.example`).
- Installing a private CA on Android and iOS (README "Mobile apps").

## [1.8.6] - 2026-09-30

### Added
- **ManaBox imports.** Settings → Import Backup accepts a ManaBox `.txt` export, resolving each card by its set and collector number and keeping foil markers. Deck Builder can create a deck from a ManaBox decklist, and Storage can build a Box from one, filing matching cards you already own from Unsorted into it. Thanks [@batman-2099](https://github.com/batman-2099) ([#65](https://github.com/thenotoriousJeremy/bindarr/pull/65), [#66](https://github.com/thenotoriousJeremy/bindarr/pull/66)).
- **Image-list view for storage containers**, with card images scalable from 60% to 250%. Thanks [@batman-2099](https://github.com/batman-2099) ([#67](https://github.com/thenotoriousJeremy/bindarr/pull/67)).
- **Edit a deck's properties** (name, description, format, category, accent color, target size) after creating it. Thanks [@batman-2099](https://github.com/batman-2099) ([#68](https://github.com/thenotoriousJeremy/bindarr/pull/68)).
- **Unavailable deck cards are flagged**, naming the checked-out deck that holds the missing copies. Thanks [@batman-2099](https://github.com/batman-2099) ([#69](https://github.com/thenotoriousJeremy/bindarr/pull/69)).
- **Deck cards show where they are stored and can be sorted by location**, and the collection can be filtered to cards not in a checked-out deck. Thanks [@batman-2099](https://github.com/batman-2099) ([#70](https://github.com/thenotoriousJeremy/bindarr/pull/70)).
- **Camera zoom in the scanner.** Scan settings gain a zoom slider when the camera reports zoom support (`MediaStreamTrack.getCapabilities().zoom`, e.g. Android Chrome). It is hardware zoom, so the guide-box crop gets more real pixels, and the level is remembered for the next session, which suits a phone mounted over the cards ([#61](https://github.com/thenotoriousJeremy/bindarr/issues/61)).
- **Insert and reorder binder pages in place, and move a page to another binder.** A new page can be added before or after an existing one instead of always landing at the end, and an existing page can be moved to a different binder outright. The destination is checked against that binder's filing rules first, and the move is rejected with a clear error naming the cards that don't fit rather than moving anyway. Pages cannot be moved to or from a locked binder. Thanks [@shadow431](https://github.com/shadow431) ([#63](https://github.com/thenotoriousJeremy/bindarr/pull/63)).

### Fixed
- **One collection row per copy everywhere.** Rapid Add and imports (backups, CSVs, ManaBox) wrote a quantity onto a single row, so an "x5" row could be dropped into a four-slot box and could not be lent to a deck one copy at a time. They now add one row per copy, and startup splits any stacked row an earlier build left behind, keeping the copies in the original's slot. Thanks [@shadow431](https://github.com/shadow431) ([#64](https://github.com/thenotoriousJeremy/bindarr/issues/64), [#72](https://github.com/thenotoriousJeremy/bindarr/pull/72)).

## [1.8.5] - 2026-09-11

### Added
- **OIDC / SSO login.** Bindarr can sign users in through an external identity provider (Authelia, Authentik, Keycloak and other OIDC providers), linking an IdP identity to a Bindarr account by its `sub` claim. Both `client_secret_post` and `client_secret_basic` token-endpoint auth are selectable, so providers that accept only one of the two work without patching. Thanks [@JGHCode](https://github.com/JGHCode) ([#43](https://github.com/thenotoriousJeremy/bindarr/issues/43), [#45](https://github.com/thenotoriousJeremy/bindarr/pull/45), [#46](https://github.com/thenotoriousJeremy/bindarr/pull/46)).
- **Optional pokemontcgapi.com Pokémon provider.** Admins can select it after configuring `POKEMONTCGAPI_KEY` on the server. Adds English, Japanese and Simplified Chinese set/card browsing, search, artwork and scan-catalog caching, with Cardmarket EUR prices where available and TCGplayer USD fallback. Uses cursor pagination, persistent ETag caching and batched automatic refreshes for owned/decked cards, on the interval set under Admin → Instance Settings → Refresh prices and only for cards whose stored price has aged out. Listings are fetched without prices (one credit per 250-card page); a card is priced when it enters the collection and in that refresh, so search results show a price only for cards you own. Missing prices stay absent. Existing defaults, collection IDs and other providers' language support are preserved; TCGCSV does not overwrite the new provider's quotes. Thanks [@Riccskywalker](https://github.com/Riccskywalker) ([#51](https://github.com/thenotoriousJeremy/bindarr/issues/51), [#52](https://github.com/thenotoriousJeremy/bindarr/pull/52)).
- **Configurable automatic price-refresh interval.** Admin -> Instance Settings takes a refresh interval in whole days from 0 (off) to 30. Daily stays the default, which is what every install did before the setting existed; a longer interval matters for the metered pokemontcgapi.com provider, which charges credits per card refreshed ([#59](https://github.com/thenotoriousJeremy/bindarr/pull/59)).
- **Startup warning for the pokemontcg.io sunset.** Installs still configured for pokemontcg.io get one boot-time notice naming the date, so the deprecation reaches admins who have not opened Settings in a while. The same notice is in the README, `.env.example` and the Admin provider hint ([#54](https://github.com/thenotoriousJeremy/bindarr/pull/54), [#57](https://github.com/thenotoriousJeremy/bindarr/pull/57)).

### Fixed
- **OIDC ID tokens are validated, not just decoded.** The callback now verifies the token's signature and claims before trusting its subject ([#56](https://github.com/thenotoriousJeremy/bindarr/pull/56)).
- **OIDC no longer links an IdP identity to a local account by username.** Matching on a username alone let an identity provider claim an existing local account that happened to share a name; linking is opt-in and keyed on `sub` ([#55](https://github.com/thenotoriousJeremy/bindarr/pull/55)).
- **Lorcana prices never refreshed automatically.** `lorcana` was missing from the sweep-bookkeeping map, so its freshness gate answered "not due" forever. The daily timer's `force` flag hid it, and that flag is gone now ([#59](https://github.com/thenotoriousJeremy/bindarr/pull/59)).

### Performance
- **The Pokémon price sweep only refreshes cards that are actually stale**, instead of re-pricing an entire collection on every run ([#58](https://github.com/thenotoriousJeremy/bindarr/pull/58)).
- **Admin -> Catalogs stopped scanning `card_cache` once per set**, which made the page's cost grow with the number of sets ([#53](https://github.com/thenotoriousJeremy/bindarr/pull/53)).

## [1.8.4] - 2026-08-22

### Fixed
- **Card Inspector crash on card open.** Fixed a `TypeError` where opening a card in the inspector could attempt to evaluate properties on a `null` active card reference when the modal mounted prior to card selection ([#47](https://github.com/thenotoriousJeremy/bindarr/issues/47), [#48](https://github.com/thenotoriousJeremy/bindarr/pull/48)).

## [1.8.3] - 2026-08-21

### Added
- **Disney Lorcana TCG support.** Full integration for Disney Lorcana cards, sets, variants, and daily TCGplayer pricing via the Lorcast API. Includes dedicated Lorcana deck builder formats (Core Constructed, Casual, Draft), ink distribution analytics (Amber, Amethyst, Emerald, Ruby, Sapphire, Steel), card type breakdowns, and CollectorVision catalog embedding support ([#41](https://github.com/thenotoriousJeremy/bindarr/issues/41), [#42](https://github.com/thenotoriousJeremy/bindarr/pull/42)).
- **Dedicated TCG themes.** Custom theme palette options tailored for Pokémon, Magic: The Gathering, and Disney Lorcana styling across the application ([#44](https://github.com/thenotoriousJeremy/bindarr/pull/44)).
- **Comprehensive Multilingual Localization & Translation Dictionaries.** 
  - Full official 1025-species Pokémon dictionary supporting translations across Japanese, French, German, Spanish, Italian, Korean, and Chinese with prefix/suffix parsing.
  - Disney Lorcana character and subtitle translation dictionary across 6 printed languages.
  - Game-scoped language filtering ensuring only printed languages appear for each game (e.g. restricting Lorcana to EN, FR, DE, IT, ZH, JA).
  - Dynamic `/api/cards/:id/printing` endpoint enabling instant language switching with localized titles, set codes, numbers, and art across Search, Scanner, and Card Inspector.
- **Scanner & Candidate Match Enhancements.** Visual candidate sorting by similarity, full-resolution camera detection, zero-allocation buffers, and mobile card detection optimizations ([#44](https://github.com/thenotoriousJeremy/bindarr/pull/44)).

### Fixed
- **Card Inspector language selection mutation.** Fixed state updates so changing languages in the inspector immediately updates the displayed card title, set, collector number, and artwork.
- **Bidirectional foreign search query translation.** Fixed searching non-English Pokémon in English or English names in Japanese search.

## [1.8.2] - 2026-08-20

### Added
- **Collection filters take more than one value.** Set, Supertype, Type, Rarity, Condition,
  Printing, Grading, Mana Value, Language and Location are checklists now, so "Rare or
  Double rare" or three particular sets is one view instead of three passes. Game, Sort and
  the price range stay single-value. Thanks
  [@JGHCode](https://github.com/JGHCode) ([#38](https://github.com/thenotoriousJeremy/bindarr/pull/38)).
- **Duplicates can share a binder pocket.** A container's settings carry a new "Stack
  duplicates in one pocket" option: with it on, copies of the same printing of the same card
  in the same language sit in one pocket with a `×N` badge, a page's occupancy counts slots
  used rather than cards held, auto-filing sends a duplicate to its twin's slot, and dropping
  a copy onto its twin joins that pocket instead of swapping the two. Off by default, and off
  it behaves exactly as before ([#40](https://github.com/thenotoriousJeremy/bindarr/pull/40)).
- **A single container can be shared as itself.** A share link with `?container=<id>` renders
  that binder or box the way its owner sees it — pockets and page spreads, or the box
  coverflow — rather than as a flat card list. The links sit in Settings beside the
  collection, trade and wishlist ones, and appear while "share locations" is on, since that
  is the setting the view depends on ([#40](https://github.com/thenotoriousJeremy/bindarr/pull/40)).

### Fixed
- **A binder opened onto the wrong pages.** Pages were paired 1-2, 3-4, so page 1 faced page
  2 — which no binder does: page 1 is a single leaf against the inside cover, its back is
  page 2, and the pairs run 2-3, 4-5. Spreads follow that now, so a binder with an even page
  count also ends on a page alone on the left
  ([#40](https://github.com/thenotoriousJeremy/bindarr/pull/40)).
- **The container settings modal showed a raw placeholder.** Its "cards currently stored" row
  puts the count in the value beside the label, but the label it used was a whole sentence
  with a `{count}` nothing ever filled in
  ([#40](https://github.com/thenotoriousJeremy/bindarr/pull/40)).
- **The new filter popover ignored the theme and the keyboard.** It painted itself from a CSS
  variable that does not exist, so it stayed dark in the light and LCARS themes, its summary
  and clear button were untranslated English, and its checkboxes were hidden inputs no
  keyboard or screen reader could reach
  ([#40](https://github.com/thenotoriousJeremy/bindarr/pull/40)).

## [1.8.1] - 2026-08-19

### Fixed
- **A row or page rename showed up nowhere.** The name saved to `compartments.label`
  correctly, but every place that displays one reads the computed `display_label`, and
  `compartmentLabel()` always built "Row N" / "Page N" from the index without ever
  checking for a custom label — so the saved name was discarded at display time in the
  row selector, the row header and the deck-checkout locator alike. Thanks
  [@JGHCode](https://github.com/JGHCode) ([#37](https://github.com/thenotoriousJeremy/bindarr/pull/37)).
- **A second copy of a card could not be added to a deck from Browse Collection.**
  `/api/collection` returns one row per physical entry while `/api/search` groups by
  `card_id`, and the browse path fed the ungrouped rows straight into the picker: every
  row for a card was marked "added" as soon as any one copy was, which made a second
  basic land or Energy unaddable. Browse results are grouped client-side now, summing
  quantities into one `owned_qty` per card, so both paths hand the picker the same
  shape. Thanks [@JGHCode](https://github.com/JGHCode) ([#37](https://github.com/thenotoriousJeremy/bindarr/pull/37)).
- **Card art left a gap under the coloured border.** The image rendered inline, which
  reserves descender space below the baseline. Thanks
  [@JGHCode](https://github.com/JGHCode) ([#37](https://github.com/thenotoriousJeremy/bindarr/pull/37)).
- **Catalog builds failed on Scryfall art.** Its image CDN rejects a request with no
  User-Agent — a 400, which reads like a bad URL rather than a missing header. Thanks
  [@JGHCode](https://github.com/JGHCode) ([#37](https://github.com/thenotoriousJeremy/bindarr/pull/37)).

## [1.8.0] - 2026-08-19

**Scanning is a different pipeline.** The perceptual-hash + bag-of-visual-words
recall stage and the ORB verify stage are gone, replaced by two small ONNX models:
`cornelius` finds the card's corners, `milo` embeds the dewarped card as a 128-d
unit vector, and a brute-force cosine sweep over a prebuilt catalog names it. On
the same 100-card noisy MTG sample the old stack scored 78.0% exact printing /
88.0% right card in 1187 ms; this scores 76.0% / 90.0% in 310 ms — and it replaces
~2.6 GB of per-set indexes and whole-game rollups with two model files and one
catalog per game and language, at roughly 5 MB per 10k cards. There is no index
build in the scan path at all, so scanning a set needs no "preparing set" wait.

Both models are AGPL-3.0 ([milo](https://huggingface.co/HanClinto/milo),
[cornelius](https://huggingface.co/HanClinto/cornelius)) while Bindarr is MIT, so
shipping them enabled is a licensing decision and not only a technical one.

**A card in another language is a card, not an English card with a label.** The
language of a copy now decides which printing it references, so it carries that
printing's name, artwork and price rather than the English row's; the name shows as
the card is printed everywhere it appears, while the English name stays searchable
alongside it. Prices for those printings improved in the same pass — Cardmarket
quotes are read where TCGplayer has no listing, the currency shown is the one the
marketplace quoted, and a price standing in from the English printing says so.

### Added
- **TCGdex is the Pokémon provider on a new install, and choosing is now possible.**
  `app_settings.pokemon_provider` has existed since 1.7.2 with no way to set it, and
  only half of the app read it — the card lookups followed the setting while the set
  catalogue always came from pokemontcg.io, so an install switched by hand browsed a
  set list numbered by a provider none of its cards came from. The setting now drives
  the set sync too (218 English sets with release dates and series, against
  pokemontcg.io's 174), and there is a selector in Admin → Instance Settings that
  re-syncs the set list and rebuilds the TCGplayer product map behind it. Measured
  per card lookup: 57-206 ms via TCGdex against 971-1963 ms via pokemontcg.io, which
  also answers 5xx often enough to need a retry policy. TCGdex needs no API key and
  is the only one of the two that carries non-English cards.

  **Upgrades keep pokemontcg.io.** The two providers number the same sets
  differently (sv1/sv01, pgo/swsh10.5, me1/me01), and every cached card, scan catalog
  and collection row was built against one of those numberings — so only a database
  with no Pokémon sets and no Pokémon cards starts on TCGdex. Switching an existing
  install is an explicit admin action, and the set rows its cards still reference are
  kept even when the new provider does not list them.
- **First run creates its own owner account.** A new install no longer generates an
  admin password and prints it to a log nobody reads (and few people then change).
  The users table starts empty, the login screen turns into a set-the-owner-password
  form, and `POST /api/auth/bootstrap` creates the account with admin rights, refusing
  the moment any account exists. `DEFAULT_ADMIN_PASSWORD` still seeds it up front for
  scripted deploys. Either way the account is named `admin` — the name is fixed, not
  the owner's to pick, so it is the same one whichever way the install started and the
  one the orphan-row adoption looks up. That adoption now runs from the bootstrap route
  too, so a database carrying pre-multi-user rows (`user_id IS NULL`) does not show an
  empty collection to an owner account created through the UI. Existing installs are
  untouched: they already have accounts.
- **The setup wizard covers the whole app, not just scanning.** Six steps: language,
  which games you collect, the scanner's models and catalog, the optional provider
  keys, your binders and boxes, then a one-page tour of what each tab is for. The
  language comes first and is translated like the rest of the app, so the steps that
  explain a decision arrive in the language the admin reads; it is the same setting as
  Settings → Language.
  Completion is stored on the server (`app_settings.setup_complete`) rather than in
  localStorage, so closing it halfway resumes at the next login on any device.
  Every install is offered it once, upgrades included — the wizard is where
  catalogs, games and the provider keys are explained, and an install that predates
  it has never seen that tour. "Skip setup" dismisses it permanently.
- **Catalogs replace scan indexes** (Admin → Catalogs). A catalog is one game and
  language, and building it does two things: walk every set the provider lists and
  pull its cards into `card_cache`, then embed each one's artwork. Those were never
  one job before, and the first half was the half nobody ran — card caching used to
  happen only as a side effect of indexing, so Pokémon held 7,118 of 20,460 English
  cards (35%), with 104 of 174 sets holding just the handful their owner happened to
  have. Both phases resume, a stop still writes the partial catalog, and a set with
  no data in the chosen language counts as a gap rather than a failure.
- **Coverage is shown with a denominator**, because "built, 3,297 cards" reads as
  complete and is not. English counts against the set catalogue; other languages
  count against the provider's own set list for that language, so a Japanese
  Pokémon catalog reads *3,297 of 16,192*.
- **Corner detection runs in the browser**, on a worker thread, using the same
  `cornelius` model the server dewarps with — so the outline on screen is by
  construction the crop that gets matched, and the client uploads one rectified
  448×448 square instead of a JPEG per preview frame (~2.7 MB per minute of pointing
  the camera at a card).
- **`scripts/measure-scan-floor.js`** — measures the scan gate instead of guessing
  it. For each sampled card it searches the catalog twice, once normally and once
  with the card's own row masked out (which is exactly what a card missing from the
  catalog looks like), under two degradation regimes, and prints what every
  candidate threshold would cost in wrong answers accepted and right answers
  rejected.

### Fixed
- **Non-English Magic cards were mostly unpriced.** Scryfall quotes `usd` from
  TCGplayer and `eur` from Cardmarket, and only the first was read — but TCGplayer
  lists English Magic almost completely and non-English barely at all, so whole
  languages sat at 0.00 while a Cardmarket price existed: measured against the real
  cache, 241 of 1,205 Spanish rows priced, 53 of 194 Italian, 11 of 61 Simplified
  Chinese, against 96,090 of 103,656 English. A printing with no USD price now takes
  its EUR one and records `price_currency` accordingly. Never a mix inside one row —
  a normal price in USD beside a foil price in EUR is a pair that cannot be compared.
  Owned cards pick this up on the next daily sweep.
- **Prices in another currency were shown with a dollar sign.** Stored prices are not
  converted (an exchange rate is a live number this app has no source for), so a
  Cardmarket-priced card was quoted at €4.50 and displayed as $4.50. The symbol now
  follows the row's `price_currency` everywhere a card price is shown, including the
  price-history axis and tooltip. Amounts the owner typed or paid still show in the
  app's default.
- **A German or Korean Pokémon card was priced as if it were English.** TCGplayer
  sells Pokémon in two catalogues, English and Japanese, so every other language is
  matched to the English product for the same set and number. That is the closest real
  number and better than 0.00, but it is not this printing's price — a German card
  usually trades below the English one, and a Korean one is often not listed at all.
  Such rows are recorded as their own price source and the card inspector now labels
  the price "TCGplayer (English printing)" instead of presenting it as a quote for the
  card in hand.
- **A card added in another language kept its English name.** The copy's language and
  the printing it points at were two separate things: the localized name lives on the
  card_cache row (`printed_name`), so picking a card from an English search and then
  setting Language to Japanese filed the copy against the ENGLISH printing — English
  name, English art, English price, permanently. Only the camera scan resolved the
  localized printing. Every add now routes through the same swap (search, Quick Add,
  bulk add, rapid add, slab add, scan), for all eleven languages in
  `shared/languages.json`. A card never printed in the language asked for keeps the
  printing that was picked, which is still what the user owns.
- **Names showed in English outside the collection grid.** Deck lists, the deck
  picker and preview, the checkout pull list and its "Missing …" warning, filing
  recommendations, the slab picker, the scanner's toasts and its debug candidates all
  read the English `name` column directly. They show the printed name now; `name`
  stays English where logic depends on it, so the four-copy deck rule still counts a
  Japanese and an English copy as the same card and CSV exports are unchanged.
- **A Japanese Pokémon card could only be found by typing Japanese.** TCGdex
  publishes one name per language, so a localized row carried the localized name in
  both `name` and `printed_name` and nothing English was left to search. A card being
  added now learns its English name from its own English printing when one exists (one
  request, cached), and the TCGdex price sweep backfills rows added before this.
  Display still reads `printed_name`; search reads both columns.
- **Re-caching a card silently reset columns no provider writes.** `card_cache` was
  written with `INSERT OR REPLACE`, which deletes the row and inserts a new one — so
  every column outside the provider's own list went back to its default, taking
  `price_1st_edition` (written only by tcgcsvApi) with it on every price sweep. It is
  an upsert now, which also protects the learned English name above.
- **Korean Pokémon scans found nothing at all.** The same photo scanned as English
  named the card immediately. A candidate from the ready-made Pokémon catalog is a
  TCGplayer product id, so it is resolved by set and collector number — and that set
  id is always an English one, while Korean, Japanese and Chinese Pokémon sets are
  their own releases (SM1M, S12, SV2a) rather than localised editions of the English
  ones. Asking TCGdex/ko about `base6` therefore returned nothing for every
  candidate, and a scan that had identified the card correctly reported "no confident
  match". The lookup now falls back to English when the scanned language has no such
  set, in the route and in the client's own retry, and the English card it hands back
  says so: the picker, the auto-add window and the add drawer all print a note that
  no card data exists in that language and this is the English printing standing in
  for it. The copy is still filed in the language being scanned, which it already
  was.
- **The scanned card now reads as the card.** Its name and collector number were the
  smallest text on screen in both the match picker and the add drawer, under a
  picture and a title that say nothing about which printing this is; they are now the
  largest, with the set name demoted beneath them. On a phone the add drawer was
  tuned to fit inside 80vh by shrinking everything — 65px of card art, 0.7rem labels,
  40px controls — which left a cramped strip at the bottom of a mostly empty screen;
  it now takes 92dvh (`dvh`, so the address bar cannot cut it off), with 104px of art
  and 44px touch targets. **"Different printing" is gone** from the drawer — it asked
  the provider for every printing of the name, which is a search, not a scan
  correction. "Other matches" stays: it is the escape for the scanner picking the
  wrong card.
- **Japanese Pokémon scans returned the wrong card.** Three causes, all of which
  had to go:
  - **A cosine sweep never returns nothing.** TCGdex serves card records for 28 of
    the 177 Japanese Pokémon sets it lists, so a Japanese catalog holds ~3.3k of
    ~16k cards — and every card outside those 28 sets was answered with the nearest
    of the wrong 3.3k, sometimes at a similarity high enough to auto-add. A scan in
    a non-English language now also sweeps the English catalog, because the artwork
    is identical across languages and English has a row for nearly every card the
    other catalog is missing; the answer is then re-expressed in the scanned
    language by set and collector number. The right card in the wrong language beats
    a wrong card in the right one. Verified on Japanese cards matched against the
    English catalog alone: スズナ → Candice, モンジャラ → Tangela, ダブラン → Duosion.
  - **A card the catalog has never seen now says so.** The response carries
    `notInCatalog` when the winner does not stand clear of ranks 2–11 of its own
    catalog, the client refuses to auto-add on it, and the candidate list is still
    shown — a bad photo and a missing card look identical from the server, and one
    of the candidates is right often enough to be worth the glance. The gate is that
    gap and not an absolute cosine because absolute cosine tracks photo quality:
    over 60 cards per catalog, a 0.65 cosine floor let 31–41 of 60 strangers through
    on clean input but 15–19 on degraded input, while a 0.10 gap held at 11–12 in
    both, rejecting no correct answer in any run.
  - **Non-English artwork was embedded at thumbnail resolution.** TCGdex's cached
    image url is `/low.png` (245×337, deliberately small so card grids stay cheap),
    so every TCGdex row was embedded from an upscaled blur while the camera handed
    over a sharp 448 crop. Builds now embed `/high.png` (600×825) without changing
    what the UI loads, and resume compares the url actually *embedded*, so raising
    the resolution rebuilds the old vectors instead of silently keeping them.
    Rebuild a Pokémon catalog to pick this up.
- **A set-scoped scan no longer widens itself.** Set ids do not survive a
  language — `SV4a` names no row in the English catalog — so a catalog with nothing
  in scope is dropped from the sweep rather than searched unscoped, which would have
  reintroduced the very wrong-card answer the scope exists to prevent. The filter is
  only ignored when *no* catalog has rows in scope, since "no match" for a card
  that is plainly there is the worse failure.

- **Scanning could not work in Docker at all.** The image never carried the two
  ONNX models and nothing fetched them, while `CV_MODEL_DIR` defaulted to a path
  inside the image — so a container had no models, and any catalog an admin did
  manage to build was discarded by the next image update. The image now sets
  `CV_MODEL_DIR=/app/database/models` on the persisted volume, `scripts/fetch-models.mjs`
  provisions the models (and optionally the published fallback catalogs) with their
  sizes verified, and startup names that command when they are missing instead of
  leaving the first scan to fail. `SETS_DIR` and `INDEX_DATA_DIR` are gone with the
  indexes they pointed at.
- **Removed the "let members build individual set indexes" setting.** There are no
  per-set indexes to build; catalog builds are admin-only because they walk an
  entire provider. The toggle, its API field and its strings are gone. The column
  stays unread — dropping it would mean a SQLite table rebuild for nothing.

### Changed
- **`opencv-wasm` is gone** from the scan path; the runtime is `onnxruntime-node`
  on the server and `onnxruntime-web` in a worker on the client. Name the execution
  provider explicitly in the browser: WebGPU measured 1075 ms per frame for
  `cornelius` against 80 ms on wasm.
- **The Scan Detail slider's recall knobs are inert.** Every scan is one 448px
  embed and one cosine sweep per catalog, so `recallK`/`orb` tune a pipeline that no
  longer exists; upload resolution and the auto-add confirm window still do what
  they say. The request keeps sending both fields so an older backend behaves.

## [1.7.2] - 2026-08-17

**This release is what an install carried over from an older version needs to
build scan indexes again.** A fresh 1.7.0 install was fine; one whose
`/app/database` volume predates it was not, and neither the panel nor the logs
said why. 1.7.1 made the failure legible and 1.7.2 repairs it, so upgrading an
old install to this version needs nothing from the operator — start it and the
volume is handed over on boot.

### Fixed
- **`EACCES: permission denied, mkdir '/app/database/index/.staging-mtg'` — a scan-index build could not write to its own data directory.** This is the upgrade case specifically: the entrypoint handed the volume to the `node` user only when `/app/database` itself was root-owned, so a root-owned *subdirectory* inside an already-handed-over volume was never fixed: the entrypoint's own `mkdir -p` creates `index/` and `sets/` as root, and on any volume that had already passed the old check they stayed that way. It now hands over whatever is not node-owned, which costs one stat walk and no writes on a healthy volume, and it no longer creates those subdirectories at all — the server creates them at startup as its own user, so they cannot be born root-owned. Startup also probes both directories with a real write and, where neither fix reaches (a bind mount whose `chown` no-ops, a compose file overriding `user:`), says so in one line instead of leaving a build to discover it hours later. Running installs can be fixed without upgrading: `docker exec -u root bindarr chown -R node:node /app/database`.

### Changed
- **The backend unit suites run under `node --test`** — one runner invocation for all 23 files instead of 23 chained `node test/*.js` calls, so a failure reports as a test result rather than as an exit code, and the whole suite is one summary. The e2e runner is unchanged and still runs after them (6 suites, 36 cases).
- **`test/crop.test.js` is gone**, and with it the `.bench-cache/` ignore rule. It was a benchmark, not a test: it downloaded card art to measure crop quality, so it needed the network, took the longest of anything in the suite, and could not fail in a way that meant "this build is broken".

## [1.7.1] - 2026-08-17

### Fixed
- **A scan-index build that could not start took the server down with it.** `globalIndex.startBuild` launched the build without catching its promise, and the staging-directory setup runs before `build()`'s own `try` — so an unwritable data directory rejected unhandled, which ends the process on Node 20. The click that started it got a dead connection, or a reverse proxy's HTML error page, instead of a message.
- **The scan-index panel reported every non-JSON response as `JSON.parse: unexpected character at line 1 column 1`.** It called `res.json()` unconditionally, so a 404 from an older backend, an HTML error page from a proxy, or an empty body all arrived as the same message naming neither the request nor the status. It now reports the status, the URL, and what actually came back.

## [1.7.0] - 2026-08-17

### Added
- **Read-only API keys** — a per-user key, generated in Settings, for reading a collection from outside Bindarr (a dashboard, a tracker) without a session that expires overnight. It never expires, and that is acceptable only because it is read-only: `authenticateToken` refuses any non-GET request made with it, `requireAdmin` refuses it outright, and `/auth/me` strips the account's other provider keys so a key pasted into a dashboard config cannot leak the PSA or TCG one.
- **`GET /api/stats/networth`** — value, spent, gain, `byGame`, and `currencies` as a *list*, in one pass over the collection. Providers quote in USD and EUR and the total sums them as-is, so naming a single currency would be a lie.
- **Per-copy card values** — `collection.market_value`, typed by the owner or fetched, which `resolveCardPrice` prefers over every provider column. One column, so net worth, set totals, price sort and exports all read the same number regardless of origin. Needed because every price source here (TCGplayer, Scryfall, Cardmarket) quotes the *raw* card, and a PSA 10 is not the raw price plus a bit.
- **Graded-slab price lookup** for Pokémon, from an optional PokemonPriceTracker key: PSA, BGS and CGC, half grades included, from `ebay.salesByGrade`. A button and never a sweep — that provider bills per card returned and the free tier is 100 credits a day. When a grade has no sales the refusal names the grades that do.
- **PSA cert lookup and slab grading**, TCGCSV pricing, and per-card art overrides.
- **Binder drag-and-drop** — drag a card from Unsorted into a pocket, drag a filed card to another pocket (empty moves, occupied swaps, across the spread included), or drag one back to the queue to unfile it. No backend change: `/collection/:id/place` already swapped and moved. Custom-order binders, mouse only; touch keeps filing by tap under Arrange, since a touch drag would swallow the page-swipe.

### Changed
- **Code-free scan matching recalls with BoVW** instead of CLIP, and the global index pipeline was rebuilt around it.
- README rewritten around Docker, with the non-setup material moved to PROJECT.md. Settings now keeps every provider key in one panel instead of four.

### Fixed
- **`/api/export` answered 500 on every current database.** It selected `c.sub_location_1`, a column `db.js` drops the table to remove, and its market price was `cc.price_trend` flat — wrong for every foil, 1st Edition and slab. Rebuilt from the compartment and priced through `resolveCardPrice`.
- **The card inspector showed the price resolved for the *saved* printing**, so switching foil type changed nothing until a save and a refetch. It resolves live now.
- The Pokémon provider is decided once, and by provider rather than by language.

## [1.6.1] - 2026-08-04

### Added
- **Eight new locales** — es, fr, it, ko, pt-BR, ru, zh-Hans, zh-Hant — plus German and Japanese completed, all ten reporting a full key count. Plurals follow each language's own CLDR categories rather than English's two: one form for ja/ko/zh, three for es/fr/it/pt-BR, four for ru with correct case declension.

### Fixed
- `container.type.other` and its sibling key are renamed. `check-locales.mjs` reads a key ending in a plural category as a counted phrase, so `other` made the checker demand a `container.type.one` from every language with more than two plural forms. The stored database value is unchanged; only the lookup key moved.

## [1.6.0] - 2026-08-04

### Added
- **Card languages** (#25) — language is recorded per copy. MTG printings come from Scryfall and non-English Pokémon cards from TCGdex, since pokemontcg.io has no data for them at all, prices included. Set indexes and scanning are per game *and* language, because the art and the set lists both differ.
- **Translatable interface** (#25) — every string lives in `frontend/src/locales/en.json`; a translation is that one file copied and translated, with no code or tooling, and untranslated keys fall back to English individually. See `docs/TRANSLATING.md`.
- **Hide games you don't collect** (#26) — a per-device Settings toggle removes a game from every picker, tab and filter. Display only: nothing is deleted and export is unchanged.
- **HTTPS listener** (#27) — browsers only hand the camera to a secure context, so `http://<lan-ip>:3001` could never scan and showed no prompt to accept. The image now serves the same app on 3443 with a self-signed certificate generated beside the database, so phones can scan without a reverse proxy. HSTS stays off while that certificate is self-signed, or clicking past the warning becomes impossible.
- `backend/test/crop.test.js`, a measured recall gate for scan cropping, which caught silent crop regressions.

## [1.5.2] - 2026-07-29

### Fixed
- **`latest` tracked `main` rather than the newest release, and pointed at a different digest than the version tags.** It was gated on `refs/heads/main` while the semver tags only apply on a tag ref, so the two were published by separate runs. The README tells self-hosters to run `:latest`, which handed them whatever was last merged — including states whose server binaries did not start. `latest` is now applied on `v*` tags alongside the version numbers, on one digest; `main` publishes **`edge`** for anyone tracking unreleased work. The Docker workflow gained `workflow_dispatch` so a release's image tags can be republished without moving its git tag, and the README documents what each tag points at.

No application code changed in this release.

## [1.5.1] - 2026-07-29

### Fixed
- **The self-hosted server binary exited immediately on launch** with `Cannot find module '../../../shared/cardOrder.json'`. `compartmentSort.js` reads the canonical card-order tables from the repo-root `shared/` directory, which the release job never copied into the packaged tree — so **every server binary from v1.4.x onward was affected**. Docker images and the mobile apps were never affected; both keep the repository layout, where the path resolves. Nothing caught it because the whole test suite runs from source.
- CI now **boots the assembled binary and polls `/api/health`**, failing the build if it exits or never answers. Source-based tests are structurally blind to packaging faults.
- The launcher no longer dies silently: it prints the failure, points at the issue tracker for a missing-file error, and waits for a keypress — while still exiting immediately when stdin is not a TTY, so running it as a service or piped into a log is unchanged.

## [1.5.0] - 2026-07-28

### Added
- **Search & Add paging** — 30/60/120/250 per page with a Load more button and the provider's real match count, replacing a hard 50-result cap. Scryfall's default collapse to one printing per name is off, so "Sol Ring" returns its 55 printings rather than 2. A set plus a collector number identifies exactly one card, so that pair opens Quick Add directly. Digital-only prints (Alchemy rebalances) are excluded — no physical card exists.
- **Multi-select with shift-click ranges** in Search & Add, using the same hook, long-press gesture and visuals as the collection, which gains range-select too. **Bulk add** puts a whole selection in with one action, sharing the single-add path so placement and price history behave identically.
- **Rapid Add** — pin a set, type a collector number, press Enter; the field keeps focus for the next card, with a running receipt and per-card undo. **Owned badges** show what is already in your binder while browsing a set, and set codes autocomplete over every known set for both games.
- **About Bindarr panel** — version, update check against GitHub releases, and one-click bug report or feature request with version, platform and browser prefilled (nothing is submitted until you review it on GitHub). The version is baked in at build time, so it shows even when the backend is unreachable, and a frontend/backend version disagreement is called out as a half-finished update.
- Full-screen card art in the Search & Add drawer, sharing one viewer with the collection inspector.

### Changed
- **`pokemon_cards.db` is renamed to `bindarr.db`** — a leftover from when this was PokeKeep, a Pokémon-only tracker. Upgrades migrate automatically on first start: the old file is renamed along with its `-wal`/`-shm` sidecars, never overwriting an existing `bindarr.db`, and falling back to the old file if the rename fails rather than opening an empty database. A pinned `DB_PATH` on the old filename keeps working, and existing `pokemon_cards.*.bak` backups still list and restore.
- **Price history ranges are now 30D and All.** 1Y and 5Y could never show anything different — no card API sells back-history, so they redrew the same line under a different label. Pokémon charts use Cardmarket's real `avg30`/`avg7`/`avg1` rolling averages, each plotted at the midpoint of the period it averages rather than its start.

### Fixed
- **Repeated Scryfall `429`s**, from two real faults: the published limits are per endpoint (`/cards/search` and `/cards/collection` allow 2/second, not the 10/second that covers other methods), and a `429` only backed off the request that received it while the queue behind it kept firing and renewed the penalty. All Scryfall traffic now pauses for the window Scryfall asks for.
- Price sweeps batch through `/cards/collection` at 75 identifiers per request — a 160-card sweep went from 160 requests over ~50s to **3 requests in 2.1s** — and run at most once daily, matching Scryfall's own price cadence. The boot sweep previously re-ran on every restart.
- **Snapshots are recorded only when the price changes**, and use millisecond timestamps. One card had accumulated 335 snapshots covering 3 distinct prices; flat runs now collapse on read to 14 plotted points without losing shape. `recorded_at` is part of the primary key, so two genuine moves inside one second silently dropped one.
- **MTG search reported a throttled or unreachable Scryfall as "no cards matched"** — the same misleading-empty-result class fixed for Pokémon in #23. It now serves cache, or reports the outage honestly. The MTG rate-limit banner no longer suggests a pokemontcg.io API key; Scryfall does not use one.
- Search & Add opened on Pokémon regardless of the Settings default game, and searching a Pokémon set with no card name returned nothing at all.

## [1.4.30] - 2026-07-21

### Added
- **Default Card Stacking** — collection views now default to stacking identical cards. Added stacking toggle filters (unstack, group by condition, group by printing) to the shared collection view.
- **Bidirectional Rarity Sort** — added `Rarity (High-Low)` and `Rarity (Low-High)` sorting to main and shared collection views.
- **Shared Theme Support** — share links now preserve and force active theme via `?theme=` URL query parameter (e.g. `?theme=lcars` or `?theme=light`).

### Fixed
- **Chart Tooltip Text Readability** — styled Recharts chart tooltips across all themes (Dark, LCARS, Light) so hover popups are always crisp and legible.
- **Single Card Quantity Badge** — hid the `x1` quantity tag on single cards in shared collection view.
- **Location Slot Number in Card Inspector** — fixed card inspector pop-up to accurately display slot number across 0-indexed and multiplier position encodings (e.g., `binder • Page 1 • Slot 1`).

## [1.4.25] - 2026-07-21

### Added
- **Notes** — a standalone notebook tab for free-form notes (wishlist ideas, deals, trade plans), separate from card entries. Create, edit (saves on blur), pin to top, and delete. Includes client-side search over title/body and sort by recently updated, recently created, or title.
- **Per-card notes** — collection entries now carry an optional free-text note (provenance, condition details, trade plans), editable in the card inspector and shown on the card's detail view.

## [1.4.21] - 2026-07-21

### Fixed
- **Sign Up button never appeared in the native app** even when the server had registration enabled. The login screen fetches `/api/auth/config` once on mount, but on a native cold start the WebView renders before the CapacitorHttp bridge/network is ready, so that fetch failed and `registrationEnabled` stayed `false` with no retry. The config check now retries on failure (up to 5x, 1.5s apart), refetches when the app resumes, and is debounced so a freshly-typed server address is checked once it settles. A genuine `200 {registrationEnabled:false}` still stops immediately, so invite-only servers are unaffected.

## [1.4.20] - 2026-07-21

### Fixed
- **Scan settings panel shifted the buttons when toggled.** Opening the gear panel pushed the whole action row (Stop / Auto / Capture / gear) down, so the gear moved out from under your finger. The panel now expands below the button row (`order: 2`); the buttons stay put whether settings are open or closed.
- **Manual exposure slider did nothing until you moved it *and* pressed Auto.** `changeExposure` set `exposureMode: 'manual'`, but `exposureCompensation` is an EV bias that only applies on top of continuous auto-exposure — in manual mode the camera drives exposure by exposureTime/ISO and ignores the compensation. The slider now applies compensation in `'continuous'` mode, so it takes effect live on the first move (Android back cameras).

### Changed
- **Camera preview is a consistent size across devices and the packaged app.** An inline `aspectRatio` override made the preview box jump to each camera stream's own ratio once it loaded, so the box was a different size on every device. Removed the override so the box stays locked to the trading-card 5/7 ratio, and switched `.camera-video` to `object-fit: cover` (with the crop mapping switched from `min` to `max` to match) so the live video fills the card box edge-to-edge with no letterbox bars.

## [1.4.18] - 2026-07-20

### Fixed
- **Scanning died after ~67 cards** with `preprocessCard failed: undefined` / `scan-match failed: undefined`, permanently until the backend restarted. Root cause: the ORB verify loops (`inlierCount` in `scanMatch.js`, `inliers` in `setIndex.js`) leaked an embind `DMatchVector` wrapper (`knn.get(i)`) on every match row — it was never `.delete()`d. The opencv-wasm heap grows and never shrinks, so the leak ratcheted memory up (128 MB → 1 GB+) until `memory.grow()` failed and OpenCV aborted with a numeric error (hence the `undefined` message). Every subsequent OpenCV call then failed instantly, and since the backend process held the dead heap, restarting the app didn't help. Fixed by deleting the wrapper each iteration; the heap now stays flat.

### Performance
- **Set-scoped scan verification is now parallel** across a warmed worker-thread pool (`backend/src/scanPool.js`, `scanWorker.js`), each worker holding its own opencv-wasm instance. The independent per-printing ORB verifies are sharded across cores; results are identical to the previous single-threaded ranking (lossless). Measured on a 771-card set: **7079 ms → 2306 ms (4 workers) → 1457 ms (8 workers)**. Configurable via the new `SCAN_WORKERS` env var (default `min(4, cores-1)`, `0` disables). `matchSet` is now async; the pool is warmed at server startup so the first scan doesn't pay worker spawn + wasm load.
- Faster candidate feature loading in the global path: `readOrb` builds descriptor Mats via `Mat.data.set()` instead of `matFromArray(Array.from(buf))` (~53 ms/scan saved on 250 candidates; identical bytes).
- Worker threads no longer open a SQLite connection each: `scryfallApi`/`tcgApi` (which pull in the DB) are lazy-required inside the build/preview paths only, keeping the verify path DB-free.

### Diagnostics
- Opt-in `SCAN_RANK_LOG=1` appends one line per confident scan to `backend/scan-rank.log` recording where the winning card sat in the CLIP recall list — for measuring whether the global-path `RECALL_K` (250) can be lowered. Off by default, zero overhead.

### Storage
- Removed the category-map filing feature from the storage view (`showCategoryMap` / category-to-page filing) in `LocationManager.jsx`.

## [1.4.0] - 2026-07-15

### Features
- Bulk-set condition and printing on selected cards from the collection long-press/select bar (`POST /api/collection/bulk` actions `condition` and `printing`).
- Split a total price paid for a pack or deck across cards into per-card `purchase_price` (`bulk` action `purchase_split`), weighted by market value or evenly, chosen at apply time. Integer-cent math keeps the parts summing to the exact total (`backend/src/utils/splitPrice.js`). Available in the collection bulk bar and the scanner's Recent Scans panel.

### Scanner
- Tap the auto-add countdown popup (Fast/Balanced/Accurate tiers) to pause and adjust condition/printing before the card is saved; ignoring it lets the normal auto-add proceed. Turbo remains instant.
- Quick-add fields: larger +/- quantity stepper; the rarely-changed Language field is dropped from the scanner quick-add.
- Tighter camera preview height on small screens.

### Storage
- Mobile filing: below 1024px, view the container detail and Unsorted queue one at a time via a segmented toggle; during filing the binder stays on screen (recommended slot blinks) with a compact pinned filing bar for Placed/Skip, and the view auto-follows the recommended slot.
- Custom (manual) container order is saved when all sort rules are removed; guidance text updated accordingly.
- Removed the Auto-Assign Categories action.

## [1.3.0] - 2026-07-14

### Fixed
- Replaced `COUNT(*)` with `COALESCE(SUM(quantity), 0)` in storage capacity calculations across `collectionHelpers.js`, `compartmentSort.js`, and `storage.js`.
- Fixed N+1 database access loops in multi-quantity card creation (`POST /api/collection`) and bulk operations (`POST /api/collection/bulk`).
- Fixed serial loop in deck checkout allocation (`checkedOutAllocation`) using a single SQL `JOIN` query.

### Performance & Memory
- Implemented `withTransaction` atomic SQLite transaction management in `db.js`.
- Refactored physical container re-sorting (`POST /api/locations/:id/resort`) using SQL `CASE ... WHEN` batch updates.
- Added single-pass JSON metadata pre-parsing (`types`, `subtypes`, `color_identity`) in `compartmentSort.js`.
- Added composite SQL performance indexes for compartment lookups, location ordering, card search, deck checkout, tag joins, and audit log ordering.

### Features
- Added custom user tags system (`tags` master table & `collection_tags` junction table, `/api/tags` endpoints).
- Added storage capacity alert warnings endpoint (`GET /api/locations/alerts`).
- Added append-only audit logging & action revert capabilities (`audit_logs` table, `/api/audit-logs`, `/api/audit-logs/:id/revert`).
- Added saved filter presets (`saved_filter_presets` table, `/api/collection/filters/presets`, dynamic query builder).
- Added third-party CSV strategy import mappers and hygiene export mappers for TCGPlayer, Dragon Shield, and ManaBox (`csvMappers.js`, `csvExporters.js`).

### Scanner
- Added a Scan Detail slider (Turbo/Fast/Balanced/Accurate) trading speed for accuracy per scan: upload resolution, auto-capture cadence, server-side CLIP recall depth (`recallK`) and ORB feature count (`orb`).
- Turbo runs a fixed 2-second capture cadence with an on-screen countdown ring; the metronome holds while a scan is in flight so captures never overlap.
- Instant capture cue (click + vibrate + border flash) fires the moment the frame is grabbed.
- Added manual exposure control (shown when the camera track supports `exposureCompensation`).
- Duplicate-scan handling: dedup guard set before the add request; the resolved-duplicate skip clears when the card leaves frame or a different card appears; Cancel in the candidate picker stops auto-capture.
