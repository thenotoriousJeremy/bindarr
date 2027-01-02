# Using Bindarr

- [Getting around](#getting-around)
- [One game at a time](#one-game-at-a-time)
- [Home](#home)
- [Finding a card](#finding-a-card)
- [Adding cards](#adding-cards)
- [Custom cards](#custom-cards)
- [Managing your collection](#managing-your-collection)
- [Importing and exporting](#importing-and-exporting)
- [Decks](#decks)
- [Binders and boxes](#binders-and-boxes)
- [Sealed product](#sealed-product)
- [Trades and gifts](#trades-and-gifts)
- [Managing a collection together](#managing-a-collection-together)
- [Settings](#settings)
- [Friends](#friends)
- [API access](#api-access)

## Getting around

**Home**, **Cards**, **Sets**, **Decks**, **Storage**, **Sealed**, **Trades** and **Notes** each have a tab: under the header on a computer, at the bottom on a phone, where five fit. The round button at the top right is the account menu. It has the rest of the tabs, the settings, **Admin** for admins, and **Help**, which has the version, updates and bug reports.

Turn off tabs you don't use under **Settings → Appearance**. They move to the account menu, on all your devices. Home and Cards always stay.

`/` or Ctrl K goes to the search box, `A` opens **+ Add**, `1` to `8` switch tabs, and `?` shows all shortcuts.

## One game at a time

Bindarr shows one game at a time. The name at the top of the page is the game you're in. Click it to switch. Your cards, sets, storage, decks, lists, sealed products, trades, Home and the search box all follow. The menu shows how many cards you have in each game and their value.

**All games**, in the same menu, shows everything together, with one search for every game and a table on Home. Pages that need one game, like the scanner, ask which.

Until you choose, Bindarr shows the games you have cards from, or the best-known ones if you have none. Pick yours under **Choose games**. The others are hidden, and their cards, decks and lists are kept. If you only pick one, there's nothing to switch, and the name at the top is Bindarr.

Opening something from another game, like a link to a set, switches to that game and gives you a button to go back. A list or box can hold cards from several games. It shows the ones from the game you're in and how many others there are. **All games** shows them all.

Bindarr opens in the game you used last, on all your devices. Two browser tabs can be in different games.

## Home

Home shows the value of your collection and how prices changed it over 30 days, a year or all time. Cards you buy raise the line on the chart but don't count as a change.

**To do** has your unsorted cards, trade offers waiting for an answer, and cards whose price moved more than 20% this week. Below it are your newest cards, the sets you're closest to finishing and your most valuable cards.

**Stats** (`/stats`) shows what you paid, your gain, your profit from sales, and your cards by set, type and rarity. Click a bar to see its cards. Cards with no price paid aren't counted in the gain. **Add prices** lists them.

## Finding a card

The search box searches the game you're in, or every game in **All games**. Your own cards come first, with where each one is, then every other card. Each Magic card is listed once, with its printings next to it.

Type words in any order:

| Type | Finds |
| --- | --- |
| `charizard`, `char ex` | Cards by name. The first letters of each word are enough. |
| `charizard 151`, `bolt m10` | Cards in a set, by name or code |
| `006`, `006/165`, `151 006` | A card number |
| `bolt foil`, `gengar lp`, `mew japanese`, `151 fire`, `double rare 151`, `1999` | A finish, condition, language, type, rarity or year |
| `under 5`, `over 20` | A price, in your currency |
| `in kanto binder`, `tag:grail`, `psa 10`, `graded` | A binder or box, a tag, a grade |
| `mine`, `missing 151`, `wanted`, `for trade`, `duplicates` | What you own, are missing, want, have for trade, or have twice |
| `"mew"` | Only cards with exactly that name |

The box shows how it read your search. Click a part to remove it. A word that's also part of a card's name counts as the name, and **Did you mean** offers the other meaning. Keywords like `cond<nm` and `paid>5` work here too (see [Filters](#filters)). For Magic, so does all of Scryfall's syntax, including `order:` and `unique:`.

**+** adds a Near Mint copy in the card's usual finish, or in the one you typed (`gengar lp reverse`). **Change** in the message that follows edits it. **−** removes one. Click a card to open it.

**See all** opens the results page, where you can filter by set, rarity and price, switch between three views and copy the link. **Save as view** keeps the search next to your cards on all your devices.

The first search in a game downloads its card list, which takes a few seconds. You can search the cards already there meanwhile. Offline, the box searches [your own cards](#without-a-connection).

## Adding cards

**+ Add**, at the top of every page, has every way to add cards.

**Search.** **+** next to a card adds one, Near Mint and in its usual finish, or as you typed it (`charizard lp reverse`). Open the card for more: − and + for each finish with its price, plus condition, language, where it goes and the price paid. If you leave the price paid empty, Bindarr uses today's price (see [Value](#value)). On the results page, **Select** adds one of each card you pick, or puts them on a list. You can undo all of it.

**Scan with camera.** Lay down one card at a time. Each one is added when it's recognized and shows up in the list next to the camera, where you can change how many or open it. If Bindarr isn't sure, or two cards look alike, it asks and keeps scanning, so you can answer later. It also asks when it sees the same card twice in a row, in case the card only moved. **Add to** puts the cards in a binder or box, including the ones already scanned. Turn **Auto-add** off to confirm each card first. **Search by name** finds cards the camera can't read. See [Scanning](scanning.md).

**Enter card numbers.** Pick a set, type the numbers printed on the cards and press Enter. You can type several with spaces between them. Condition, finish, language and storage stay as you set them.

- A letter after the number sets the finish of that card: `f` foil and `e` etched (Magic), `h` holofoil, `r` reverse holofoil and `p` promo (Pokémon). Finishes the game doesn't have are refused.
- `123x3` or `3x123` adds three copies. With plain numbers on both sides, the smaller one is the count.
- If the number with its letter is a card in the set, like the Magic promo `123p`, that card is added. If a number fits several cards (`3a`, `3b`), you pick one.
- **Remove** takes copies out. They go to the trash, and you can restore them from the same page.

**+ Add** on a set's page starts with that set.

**Graded card.** Type the cert number of a PSA slab, or scan the code on its label if your browser can read codes (Chrome on Android or a Mac). Bindarr looks up the card and grade, and you check it before adding. If the label fits several printings, you pick yours. This needs your own PSA key, which is free: **Settings → API keys**. For BGS, CGC, SGC, TAG and AGS, search for the card and pick its grade. The cert number is saved with it, and for PSA, TAG and AGS it links to the slab's page at the grader. Slabs count at the ungraded price until you set a custom value. See [Graded slabs and sold prices](card-data.md#prices).

**Import a file or list.** Works with exports from other apps and with plain lists. You see what was found before anything is added. See [Importing and exporting](#importing-and-exporting).

**Precon deck.** Magic precons, bundles and Secret Lair drops, by name or set. You see what's inside, its value and how many of the cards you own, then add it as cards, a deck or both, with a deck box in Storage if you want one. You can undo it all at once.

**Whole packs.** For Marvel Champions, where every pack of a kind holds the same cards. Tick the packs you have, choose where the cards go (one binder or box, a new box for each pack, or Unsorted) and add them all. Every card goes in as many times as it's in the pack. Open a ticked pack to see its cards first. **Undo** takes back the cards and the new boxes. Adding a pack you already have adds a second one.

**Sets.** The three sets you're closest to finishing come first, then every set in the game. **Started** hides the sets you have nothing from. In an open set, **Filter** works as it does in **Cards**, with everything that applies to cards you don't have. Cards you don't have are gray. Turn off **Gray out missing** to see them in color. **Not wishlisted** shows the cards you neither have nor have on a wishlist. With **Any version counts**, having or wishlisting another number of the same card in the set hides it too. Every card has − and +, and so does every finish if you turn on **Count every finish**. + adds a Near Mint copy in the set's language. − moves one to the trash. Select cards to add one of each. **Add all missing**, in the set's options, adds everything you don't have yet.

**Lists and the wishlist.** They're at the side of **Cards**. On a phone, tap the page's name. For each card, set this printing or any, the lowest condition you'd accept, how many you want and your max price. The price turns green when it's at or below that. **Add cards** searches without leaving the list, **Buy on TCGplayer** opens the missing cards there, the cart next to a card looks for it on TCGplayer, Cardmarket and eBay (up to your max price), and the options menu copies the list as text. Max prices aren't shown on a shared wishlist.

**Got it** adds the copies you still wanted to your collection, in the language and lowest condition on the list. Cards you have enough of leave the wishlist. Undo reverses both.

## Custom cards

For cards no database has, such as those from a discontinued game (Altered) or the 1999 Digimon Digi-Battle and D-Tector cards. Turn on **Custom cards** under **Settings → Games**, then choose **+ Add → Custom card**. Enter a name and a set, plus a number, rarity, type, language and picture if you like. A set is just the name you type, and **Sets** shows how much of it you own.

You can store, list, tag, share and trade custom cards like any others. They have no market price (you can still enter a price paid and a custom value) and can't go in decks.

The camera scanner knows custom cards once they have pictures and an admin has built their catalog under **Admin → Scan catalogs**. Nothing is downloaded. Build it again after adding cards or pictures. A phone without a server can't scan them.

Everyone on the server can find and collect a custom card. Only the person who created it or an admin can edit or delete it, and it can't be deleted while someone has it in a collection, a list or the trash. A phone without a server can't add pictures.

To delete a whole set, open it under **Sets** and choose **Delete set forever** from the menu. It deletes the cards you're allowed to delete and keeps the ones still in use. The set goes once its last card does.

A full backup has the card details, and restoring one as an admin brings them back. It doesn't have the pictures. Those are in the server's `card-art` folder, so back up the whole data directory to keep them. Bindarr's CSV and JSON files only bring custom cards back where those cards still exist.

## Managing your collection

The side of **Cards** has all your cards, the unsorted ones, cards for trade and favorites, then your lists, tags and saved views, and the trash. On a phone, tap the page's name. Each has its own address.

Every physical copy is its own entry. Copies of the same card are shown as one stack. Slabs and different languages never share a stack. If a stack has mixed finishes or conditions, its tile says so: **+1 FOIL**, or **Mix** for conditions.

### An open card

Click a card to open it next to the page. ← and → go to the previous and next card. Your copies are listed by finish, condition, language, grade and where they are:

- **−** moves one copy to the trash and **+** adds one like it. **Add more** adds a different one.
- **Click a line to edit it.** Choose this copy, some of them or all. To make one of four copies foil, click the line, leave **This one** on, set the finish to Foil and save. A field that says **Mixed** keeps each copy's own value unless you change it.
- **Graded** in the same form turns a copy into a slab. Bindarr can look up the grade from a PSA cert number.
- **Trade** marks copies for trade or starts a trade. **Deck** and **List** add the card to one. **More** has selling, the copy's history, marketplaces and delete.

Below that are prices, your gain, every printing with how many you own, and details. If a copy was filed as the wrong printing, use **Change printing**. The round button on the picture flips the card, shows it full screen or takes a photo of yours. If you don't own the card, you can add it to your collection or wishlist.

### Editing many cards at once

Click **Select**, or long-press a card. A tap selects the whole stack, and − and + select fewer or more. **Select spares** picks the copies beyond a playset (4 in most games, 3 in Yu-Gi-Oh!, Flesh and Blood, Star Wars: Unlimited, Riftbound and Marvel Champions). The bar at the bottom shows how many are selected, their value and what you can do with them:

- **Move to…** puts them in a binder or box, or in Unsorted.
- **Add to deck**, **Add to list**, **Mark for trade**, **Sell**, **Export** and **Delete**.
- **Edit** changes only the fields you fill in: tags, condition, finish, language, price paid, note, for trade and favorite. The price paid can be per card, or one total split evenly or by value. **More fields** has grading, custom value, date added, signed, altered, misprint, proxy and another printing. You see how many cards will change and which are skipped, for example because their game doesn't have that finish.
- **From a pack…**, once you've opened one, links the cards to it and splits its price across them.

You can undo every edit from its message. Copies that changed again since then keep the newer change. A card's history is under **More**.

### Selling

**Sell** is under **More** on an open card and in the bar for selected cards. The copies leave your collection, and the sale is saved under **Trades → Sales** with the date, the price, what you paid, your profit and the buyer if you name one. Enter one total, which is split by value, or a price for each card. The date is today unless you pick an earlier one.

**Profit from sales** on Home is what you sold cards for minus what you paid. A copy with no price paid counts in full. Undoing the sale, or restoring the cards from the trash, takes it back out.

### Tags

**+** next to **Tags**, at the side of Cards, creates, renames, recolors and deletes tags. Click a tag to see its cards. Tag cards from an open card or with **Edit**. If sharing is on, a tag can have its own public link.

### Views

Cards can be shown as pictures, a list or a table. In the table, click a cell to edit it and a heading to sort. **Columns** picks what it shows, and **Export** saves the cards you see. Prices are per copy.

Cards remembers your filters, sort order and view. With a filter on, **Save as view** gives it a name and a place at the side, on all your devices.

### Shortcuts

On a page of cards, the arrow keys move, Enter opens and Space selects. In your own cards, `+` and `−` add or remove a copy, and Delete moves the card to the trash. `?` shows them all.

### Filters

**Filter** opens a list of everything you can filter by. Type in it, for example `foil`, `over $20` or the name of a set, tag or binder, and press Enter. Or open a filter to see its values and how many of your cards have each. Active filters show above your cards. Click one to remove it. You can also sort by condition, price paid and gain.

The box takes these keywords in every game:

| Keyword | Finds |
| --- | --- |
| `cond:lp`, `cond>=lp`, `cond<nm` | A condition, or better or worse than one (nm, lp, mp, hp, dmg) |
| `finish:foil`, `finish:reverse`, `finish:etched` | A finish (normal, foil, reverse, etched, 1st, promo) |
| `is:foil`, `is:trade`, `is:fav`, `is:graded`, `is:proxy`, `is:signed`, `is:unsorted` | Copies marked that way (also altered, misprint, filed, etched, reverse, 1st) |
| `qty>=4` | Stacks of at least four |
| `paid>5`, `value<1`, `gain>10` | Price paid, value, or gain |
| `note:signed`, `tag:"trade box"`, `box:binder` | Text in the notes, a tag, or text in the name of a binder or box |
| `added>=2026-01-01`, `added<30d` | Added since a date, or in the last 30 days (d, w, m, y) |

Combine them with spaces (`cond<nm is:trade`). `-` excludes (`-is:graded`), and `or` and parentheses work as on Scryfall. Scryfall's own keywords (`t:creature c:g cmc<=3`) work for Magic cards.

### Value

A copy is worth the market price of its finish. Worn copies count for less: by default Lightly Played is 85% of the Near Mint price, Moderately Played 75%, Heavily Played 60% and Damaged 40%. Proxies count as $0. If you add a card without a price paid, Bindarr uses that day's price, so its gain starts at zero. Change either under **Settings → Prices**.

### When you delete something

It's deleted right away, and you can undo it for 12 seconds. After that it stays in **Cards → Trash** for 30 days. That goes for cards, decks, lists, notes, tags, saved views, binders, boxes, pages, sealed products, people you trade with, notification channels and binder artwork.

**Restore** brings it back with everything that was in it. Cards go back to their old spot unless it's taken. If the name is in use by then, the restored one gets a 2 after it.

Bindarr only asks first when there's no way back: deleting forever, restoring a backup, deleting an account, and replacing share links or keys.

### Without a connection

You can keep working when you have no signal or your server is off. Bindarr shows the cards, decks and storage this device last loaded and saves your changes on it: how many copies you have of a card you own, where cards are, condition, finish, notes, tags, trade and favorite marks, deleted copies, deck quantities and the wishlist.

The bar under the tabs shows how many changes are waiting. Click it to see them or undo any. They sync in order when your server is back, each exactly once, even if the connection drops partway. If one can't be made anymore, for example because the binder is full, it stays in the list with the reason.

You need a connection for prices, cards you don't own yet, trades, moving a card by hand, and deleting decks, binders and boxes.

Waiting changes are only in that browser or app. If you log out, they sync when you log in there again. If you clear the browser's data, they're lost. Open the pages you'll need once before you leave. The phone app, when connected to a server, keeps your changes too, but only shows your cards for as long as it stays open.

## Importing and exporting

### Importing

**+ Add → Import a file or list** (`/import`) takes a file or pasted text:

- a CSV from Moxfield, Archidekt, Deckbox, ManaBox, CardSphere, DeckStats, TappedOut, Dragon Shield, TCGplayer, Dreamborn.ink (Lorcana) or TCG Collector
- a ManaBox `.txt` export, another decklist, or a plain list of names (`1 Sol Ring`, `4 Lightning Bolt (LEA)`), for any game
- Bindarr's own CSV or JSON

Bindarr recognizes most apps by their column names, and **Change** picks another. TCG Collector files are never recognized, so pick it there. For other CSV files, you choose which column is which. A name is enough, and a Scryfall ID gives the exact printing. Semicolons and tabs work as separators too. If a list doesn't say which game it's for, Bindarr uses the one you're in, and asks if hardly anything is found.

You see what was found before anything is added: how many cards, how many you imported before, and how many lines to check. Each of those shows the problem (different spelling, unknown number, not in that set) and the best match. **Yes** takes it, **Other…** picks another card, and **Yes to all** takes every match shown. Lines you don't answer are skipped, and **Save them to a file** keeps them so you can fix them. Magic cards with no number get their usual printing. They're listed separately, where you can change or skip each one.

**Add to** picks a binder or box. If the file names them (ManaBox binders, Bindarr's own exports), cards can go where the file says, and Bindarr creates the ones you don't have.

Cards you imported before are skipped, so you can import the same file again when it has grown. Untick that to add them again. **Undo** removes the whole import, including any new binders and boxes. Copies with no price paid get that day's price, except from Bindarr's own files, where an empty price stays empty.

Bindarr's CSV and JSON files keep everything about a copy: notes, tags, for trade, favorite, grade and cert number, custom value, finish, and the signed, altered, misprint and proxy marks. Tags you don't have are created.

### Exporting

**Settings → Backup and export** has **Export CSV**, **Export JSON** and **Export full backup**. **Export for another app** makes a file for Moxfield, Archidekt, Deckbox or ManaBox (Magic only), TCGplayer or Dragon Shield, with one line per identical set of copies. **Export** in the Cards table saves just the cards you see.

**Restore a backup**, in the same place, restores a full backup. See [Backups](backups.md).

## Decks

**Decks** shows each deck's value and status: **Ready to play**, how many cards are missing, **Unfinished**, **Not legal** or **Taken out**. If all the cards of a ready deck are in one place, it says where. **List missing cards** makes a list of what you need. **Search and sort** also filters by status.

**New deck** asks for a name, format and size, and starts empty, from a pasted list or from a precon. When you paste a list or a ManaBox export, you see how many of the cards you own and about what the rest cost before you create the deck. A Marvel Champions list copied from MarvelCDB works too, and brings its hero along.

In a deck, **Search cards** looks through your own cards. Turn off **Owned** to search every card. **Add** puts the card in the main deck or the sideboard, whichever is open. **Deck check** lists what breaks the format's rules: size, copy limits, Commander color identity and each game's own rules. Tokens in a Magic list don't count toward the size. **Deck options** has the name, format and size, the cover card and label, **Any printing counts**, where the cards are, pasting a list, adding the deck to your collection, duplicating and deleting it.

**Sideboards.** Magic, Yu-Gi-Oh! (Side Deck), Star Wars: Unlimited and Riftbound decks have a sideboard with its own count. A card's menu moves a copy between the two. The sideboard doesn't count toward the deck's size or charts, but copy limits cover both. **Deck check** warns when it's too big: 15 in Magic constructed and Yu-Gi-Oh!, 10 in Star Wars: Unlimited Premier and Riftbound Constructed. In Commander and Brawl it can only hold the companion. Casual formats have no limit.

Imported lists keep their sideboard. Bindarr reads `Sideboard`, `//SIDEBOARD`, `[SIDEBOARD]`, `SIDEBOARD:` and `Sideboard (15)` headings, MTGO's `SB: 2 Card` lines, Archidekt's `[Sideboard]` tags, and MTG Arena's `Deck`, `Commander` and `Companion` headings. A blank line alone doesn't start a sideboard, and a Maybeboard is skipped. Exports put the sideboard after a blank line, which MTG Arena, Moxfield and MTGO can read.

**Take out** lists the deck's cards, sideboard included, by binder or box. Check them off and choose **Done** to reserve those copies for the deck. **Put back** shows the same list to return them. If another deck holds a copy, its name is shown.

## Binders and boxes

**Storage** shows every binder and box with how full it is, its value and how it's sorted. **New binder or box** asks for a type, name, size, order and which cards are allowed.

- **Unsorted cards** are counted at the top. **Put away** goes through them one at a time and shows the page and pocket, or the row and the cards on either side. Choose **Done** when the card is there, **Skip**, or **Choose another spot**. **Put all away** places the rest at once, and you can undo it. **View** lists them.
- **A binder** shows one or two pages at a time. **Binder options** has that, all cards at once, settings, artwork and lock. If a binder has a pocket for each number of a set, empty pockets show which card goes there.
- **A box** shows each row as a strip, colored by type, with its sets marked. Click a set or drag along a row to see its cards below. **Box options** has **Flip through**, for browsing the box as you would in real life.
- **Allowed games.** A new binder or box only holds cards from the game you're in. **Allow other games**, when you create it or later in its settings, lets in the rest. Cards from other games look faded and keep their spot.
- **Order.** A binder is either arranged by hand or sorted. By hand, which is the default, a new card takes the next empty pocket and nothing else moves. Sorted, a new card can shift others to another pocket. You can change this later in the binder's settings.
- **Arrange**, in a binder you arrange by hand, lets you drag unsorted cards into pockets, between pockets (a full pocket swaps) and back out. On a phone, tap the card, then the pocket.
- **Unsorted**, in an open binder or box, lists those cards next to it. **Put away** there places the ones that fit in this binder or box, one at a time or all at once.
- **Pages and rows** have their own menu: add pages before or after, rename, allowed cards, size, lock, move and remove. A small lock marks a locked page.
- **Import from ManaBox** turns a ManaBox `.txt` export into a box and fills it with your unsorted cards.
- **Artwork**, on an open page, lays your own picture across the pockets. **Print** makes the inserts at real size with cut marks. Print at 100% with *Fit to page* off, and check the 50 mm test line.

## Sealed product

**Sealed** tracks every unit you buy, so opening one box doesn't mark the other as opened. The list shows how many are still sealed, what you paid, the value of one and the difference. **Filter** searches it and switches between table and pictures. **Select** changes several at once.

- **Open one** adds the cards if the product has a list of contents. Otherwise it opens the scanner, and the cards you scan are linked to that box, with its price split across them, until you choose **Stop** or leave the scanner. **Add cards you pulled** does the same for cards you already have, splitting the price evenly or by value.
- **Open a box** in the scanner does this without leaving it: enter what a new box cost, or pick a sealed one you have, then scan. The cards scanned before aren't part of it.
- **How a box's price is split:** by value, to the cent. A card with no price counts as a typical card of the box (the median), and if none has a price they all get the same. It's split again with each card you scan and when you choose **Done**, with the prices known by then. A price paid you typed yourself stays, and the other cards share the rest. A card you sell or trade keeps its share. A card you delete doesn't. To split again later, for example after deleting cards, use **By value** or **Evenly** on the product's page. That one replaces typed prices too, and you can undo it. If you entered how many cards the box holds, each card takes its part until they're all in.
- **Sell one** records a sale under **Trades**.
- **What's inside** lists the cards and products that always come in it. Everyone on the server shares that list. Only its creator or an admin can edit it.
- **Came from** links a pack to the box it was in, and splits the box's price across its packs.
- **Anyone here can open one** lets other people on the server open a unit. Whoever opens it keeps the cards.
- **Value** is separate from what you paid, and only sealed units count. Products from the catalog can update it from TCGplayer.
- **Currency.** What you paid and values you enter are in your own currency and never converted. TCGplayer prices are in US dollars and converted at the day's rate. Without a rate, the total shows both amounts.

To search for sealed Pokémon, Magic or Lorcana products, an admin builds each game's **TCGplayer product map** under **Admin**. Refresh it after new sets come out. Prices for sealed Magic and Lorcana products are off by default; turn them on under **Admin → Server settings** before building either map.

## Trades and gifts

**Trades** starts with offers waiting for you and offers waiting for them. Each shows what they want, what you'd get and the difference at today's prices. **View** opens it with both sides, where you can accept, counter or decline. You can cancel your own offer until it's answered. If a card has no price, the page says so and leaves it out of the total.

**New trade** is one form for trades, gifts and sales. Choose who it's with, then the cards.

- With someone on your server, it's sent as an offer, and nothing changes until they accept. You both need **Trade with other users** on in Settings.
- With someone who isn't on Bindarr, it's recorded as done, and your collection updates right away.
- If you already traded with someone on your server, you can record that too, and they confirm it.

Next to the offers are your cards for trade and **People**, everyone you trade with. **Finished** has past trades and **Sales** what you sold (see [Selling](#selling)).

A trade can have cards from several games. You see the ones from the game you're in, and **All games** shows the rest. To find a card in a long list, use the search box above it. Your browser's own search only finds what's on screen.

## Managing a collection together

Under **Settings → Manage together**, pick one or more people on your server; typing narrows the list. A username that contains an @ isn't listed, since it can be an email address, so type it in full. They then have your collection in their account menu, next to their own, and a bar on every page says whose they're in.

They can add, scan, import, edit, move and delete your cards, and work on your binders, boxes, decks, lists and sealed products. The history of a card says who changed it. What they delete goes to your trash for 30 days.

Some changes can't be taken back later, the same as when you make them: a card taken off a list or out of a deck, a card planned into a pocket, a saved view, the settings of a binder, box or page, and what is written on a deck, list, tag or sealed product, such as its name, notes or price. Nothing says who made those.

They can't see your notes, trades, sales, friends or backups, or who you got a card from. They can't change your account, turn sharing on, change a custom card, re-sort a binder or box you ordered by hand, change the price of a sealed product once you typed your own total for a box of it, record a sale, take one back or delete forever. What you already share stays shared: a card they mark for trade or give a shared tag shows up there too.

Remove them on the same page. It takes effect at once. This needs a server and works in the browser. API keys only reach your own collection.

If you go back to a Bindarr without this, have everyone return to their own collection first.

## Settings

**Appearance.** With **Match the game**, each game has its own theme, and Bindarr changes to it when you switch. You can give a game another one. **Plain** is light, dark or automatic, with a touch of the game's color. **One theme for all games** uses the same one everywhere. The theme follows your account. Text size, **Reduce motion** and language are per device.

**Games** and **Prices** come next: the games you collect, your currency and how cards are valued. The list next to the page, or **Sections** on a phone, jumps to the others. Each section has its own address, like `/settings#backup`.

## Friends

The **Feed** tab shows the cards your friends add, and shows them yours. On a server with several accounts it's on for everyone, and each person can turn it off. Otherwise it's off until you turn it on. Friends can be on your server, on their own Bindarr or on a phone. Turn it off under **Settings → Appearance**. See [Friends](friends.md).

## API access

Create a key under **Settings → API keys** and send it as a bearer token:

```bash
curl -H "Authorization: Bearer <key>" http://localhost:3001/api/stats/networth
```

```json
{ "totalValue": 4210.55, "totalSpent": 2980.00, "gain": 1230.55, "gainPct": 41.3,
  "totalCards": 812, "uniqueEntries": 604,
  "byGame": { "pokemon": { "cards": 500, "value": 3100.20 }, "mtg": { "cards": 312, "value": 1110.35 } },
  "currencies": ["USD"], "asOf": "2026-08-17T17:55:40.898Z" }
```

Keys are read-only. Anything but `GET` is refused, and so are admin endpoints. `?game=pokemon` limits the numbers to one game. `realizedGain`, `proceeds` and `soldCount` cover the copies you sold. `/api/stats` returns everything on Home and Stats (sales are in `summary.realized`), and `/api/collection` returns every card. More than one entry in `currencies` means the total adds up prices in different currencies. A revoked key stops working right away.
