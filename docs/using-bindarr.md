# Using Bindarr

- [Getting around](#getting-around)
- [One game at a time](#one-game-at-a-time)
- [Finding a card](#finding-a-card)
- [Adding cards](#adding-cards)
- [Managing your collection](#managing-your-collection)
- [Importing and exporting](#importing-and-exporting)
- [Decks](#decks)
- [Binders and boxes](#binders-and-boxes)
- [Sealed product](#sealed-product)
- [Trades and gifts](#trades-and-gifts)
- [Friends](#friends)
- [API access](#api-access)

## Getting around

**Home**, **Cards**, **Sets**, **Decks**, **Storage**, **Sealed**, **Trades** and **Notes** each have a tab, under the header or at the bottom of a phone, which has room for five. The round button at the top right is your account: the other tabs, the look, sharing, backups, all settings, **People and server** for admins, and **Help**, with the version, updates and bug reports.

Turn off the tabs you don't use in Settings, under **Tabs**. They move into the account menu, on all your devices. Home and Cards always stay.

`/` or Ctrl K goes to the search box, `A` opens **+ Add**, `1` to `8` go to the tabs, and `?` lists every key.

## One game at a time

Bindarr shows one game at a time. The name at the top of every page is the game you are in, and a press on it switches to another. Your cards, sets, storage, decks, lists, sealed products and trades, Home, the search box and what you add are all of that game. The menu shows how many cards you have of each and what they are worth.

**All games**, in the same menu, looks across them: one search for every game, your whole collection together, and a table on Home with each game's cards and worth. Pages that need one game, like the scanner, ask which one there.

## Home

Home says what your cards are worth and what prices did to that over 30 days, a year or all the time you've had them. Cards you bought meanwhile raise the line, not the change. Under **To do** are the cards that aren't put away, offers waiting for your answer, and the cards whose price moved more than 20% this week. Then the cards you added last, the sets you're closest to finishing and your most valuable cards.

**More numbers** (`/stats`) has what you paid, what those cards gained, what selling made, and your cards by set, type and rarity. Press a bar to see its cards. A card with no price paid is left out of the gain; **Fill them in** lists those.

Until you choose, Bindarr shows the games you have cards of, or the best known ones while you have none. **Choose games** picks the games you collect. The others are hidden everywhere, and their cards, decks and lists are kept. With only one game on there is nothing to switch, and the name at the top is Bindarr.

Opening something of another game, such as a set from a link, switches to that game and says so, with a button that goes back. A list or a box can hold cards of several games: it shows those of the game you are in, says how many others there are, and **Everything** shows them all.

Bindarr opens in the game you used last, on all your devices, and two browser tabs can be in two different games.

## Finding a card

The search box at the top of every page looks through the game you are in, or in **All games** through every one of them. Press `/` to go to it from anywhere. Your own copies come first, with where each one is, then every other card of the game. Magic's cards are listed once each, with their printings beside them.

Type the words in any order:

| Type | Finds |
| --- | --- |
| `charizard`, `char ex` | Cards by name; the first letters of each word are enough |
| `charizard 151`, `bolt m10` | In a set, by name or code |
| `006`, `006/165`, `151 006` | A collector number |
| `bolt foil`, `gengar lp`, `mew japanese`, `151 fire`, `double rare 151`, `1999` | A finish, condition, language, type, rarity or year |
| `under 5`, `over 20` | A price, in your currency |
| `in kanto binder`, `tag:grail`, `psa 10`, `graded` | A container, a tag, a grade |
| `mine`, `missing 151`, `wanted`, `for trade`, `duplicates` | What you have, don't have, want, trade, or have twice |
| `"mew"` | Only cards with exactly that name |

The box shows how it read the line, and a press on a part takes it out. A word that is also part of a card's name counts as the name, and **Or did you mean** beside it has the other meaning. Search terms (`cond<nm`, `paid>5`, see **Finding cards** below) work here too, and for Magic every Scryfall term does, `order:` and `unique:` included.

**+** adds one copy: Near Mint, in the finish the card comes in, or as the line says (`gengar lp reverse`). **Change** in the message that follows opens the copy to edit it. **−** takes one out. Pressing a card opens it.

**See all** opens the results page, with filters by set, rarity and price, three views, and a link of its own to keep. **Save as a view** puts the search beside your cards, on all your devices. **Wanted** there looks through your wishlist.

The first search in a game fetches the names of all its cards, which takes a few seconds; the box searches what is already there meanwhile. Without a connection it searches [your own cards](#without-a-connection).

## Adding cards

**+ Add**, at the top of every page, has every way to add cards: the search box, the camera, a run of numbers from one set, a slab's certificate number, a file or a pasted list, a ready-made Magic deck, and sealed product.

**From the search box.** **+** beside a card adds one, Near Mint and in its usual finish, or in the ones you typed (`charizard lp reverse`). Open the card to choose: it has − and + for each finish the game has, with that finish's price, and the condition, language, container and price paid. Leave the price blank and the copies are recorded at that day's value (see **Value** below). On the page of results, **Select** picks several cards, to add one of each or put them on a list. Everything has Undo.

**Scan with the camera.** Lay one card down at a time: each goes in as soon as it is recognized and joins the list beside the camera, where you can count it up or down, or open it. When Bindarr isn't sure, or two cards look alike, it asks and goes on scanning; answer whenever you like. The same card twice in a row is asked about too, in case it only moved. **Where do they go?** takes them to a container, the ones already scanned included. With **Add by itself** off you confirm each card, with its finish, condition and price, before it goes in. **Type it instead** finds a card the camera can't read. See [Scanning](scanning.md).

**Type a run of numbers.** Pick a set, then type the numbers printed on the cards and press Enter, one at a time or several with a space between them. Each shows its card while you type it. Condition, finish, language and where the cards go stay as you set them. A letter after the number picks the finish of that one card: `f` foil and `e` etched (Magic), `h` holofoil, `r` reverse holofoil and `p` promo (Pokémon). `123x3` or `3x123` adds three copies; with plain numbers on both sides, the smaller is the count. A finish the game doesn't have is refused. If the number with its letter is itself a card in the set, such as a Magic promo-pack `123p`, that card is added, and where one number is several cards (`3a`, `3b`) you are asked which. **Take out** does the opposite: the copies go to the trash, and each can be put back from the same page. From an open set, **+ Add** starts with that set.

**A graded slab.** Type the certificate number of a PSA slab, or scan the code on its label where your browser can read codes (Chrome on Android or a Mac). PSA says what is in it, Bindarr finds the card, and you check it, say what you paid and where it goes. If the label fits several printings, you pick yours. That needs a PSA key of your own, which is free: **Settings → API Keys**. A number that was looked up once is remembered. BGS, CGC, SGC and TAG have no such lookup, so there you find the card and pick its grade, and the number is kept with it. A slab counts for what the card is worth ungraded until you give it a value: see [Graded slabs and sold prices](card-data.md#prices).

**A file or a pasted list.** What another app exported, or a list as you'd write it. You see what was found before any of it goes in, and only the lines that aren't clear are asked about. See [Importing and exporting](#importing-and-exporting).

**A ready-made deck.** For Magic: preconstructed decks, bundles and Secret Lair drops, found by their name or their set's. You see what is in one, what it is worth and how many of its cards you have, then choose whether it goes in as cards, as a deck, or both, and whether it gets a deck box in Storage. Undo takes all of it back.

**Set checklists.** **Sets** starts with the three sets you're closest to finishing, then lists every set of the game; **Only ones I've started** leaves the rest out. Open one: every card of a set has − and + (and every finish does, with **Count every finish** on). + adds a Near Mint copy in the set's language; − sends one copy to the trash, with Undo. Select cards to add one of each, or press **Add all missing** to add every card (or printing) you don't have yet.

**Lists and the wishlist.** They are at the side of **Cards** (on a phone, press the page's name). For each card, choose this printing or any, the worst condition you'd take, how many you want and the most you'd pay (**Up to**): a price at or under it turns green. **Add cards** searches without leaving the list, **Buy on TCGplayer** takes what is missing there, and the **…** menu copies the list as text. Your price limits are not part of a shared wishlist. **Got it** adds the copies still wanted, in the item's language and minimum condition. A wishlist card you now have enough of leaves the list; Undo puts both back.

## Custom cards

For cards no catalogue has, such as a discontinued game (Altered) or the 1999 Digimon Digi-Battle and D-Tector cards. Switch **Custom cards** on under **Settings → Games**, then choose **+ Add → A card no list has**: name and set name, plus collector number, rarity, type, language and a picture if you like. A set is just the name you type, and **Sets** shows how much of it you own.

Custom cards go into collections, storage, lists, tags, sharing and trades like any other. They have no prices (you can still record what you paid and your own value) and no decks.

The camera scanner can recognise custom cards once they have pictures: an admin builds their catalog under **People and server → Catalogs** (Custom cards), from the pictures on this server. Nothing is downloaded. Build it again after adding cards or pictures.

Everyone on the server can find and collect a custom card. Only whoever created it, or an admin, can edit it, change its picture or delete it, and it can't be deleted while anyone still has it in a collection, list or the trash. Pictures can't be uploaded on a phone running without a server.

A full backup carries the card details (an admin's restore brings them back), but not the pictures: those are files in the server's `card-art` folder, so back up the whole data directory to keep them. Bindarr's own CSV and JSON import custom cards back only where those cards already exist.

## Managing your collection

**One page for all of it.** **Cards** has everything you keep about cards at its side: all of them, the ones not put away, for trade and favorites, then your lists, tags and saved views, and the trash. On a phone, press the page's name to choose. Each has an address of its own to keep.

Bindarr keeps every physical copy as its own entry, and the collection shows copies of the same card as one stack. Slabs and different languages never share a stack. A stack that mixes finishes or conditions says so on its tile: **+1 FOIL**, or **Mix** for conditions.

**A card, opened.** Press a card and it opens beside the page, with the page still there: go on with the next card, or press ← and →. On a phone it comes up from below, and from the search box, Sets or Storage it opens at the side. It lists your copies by finish, condition, language, grade and place:

- **−** puts one copy like it in the trash, **+** adds one more. **Add another kind** adds one that is something else.
- **Press a line to change it.** The form asks what it is for: **just this one**, some, or all of them. To make one of four copies foil, press the line, leave "just this one", set the finish to Foil, save. Where the copies differ a field says **Mixed**, and each keeps its own unless you change it.
- **It's graded** in the same form turns a copy into a slab. A PSA number can be looked up for its grade.
- **Trade** puts one copy or all of them up for trade, or proposes a trade. **Deck** and **List** put the card on one. **More** has selling, the copy's history, the marketplaces and the trash.

Under them are its prices and what your copies gained, every printing with how many you have of each, and its details. **Mine is a different printing** corrects a copy filed under the wrong one. The round button on the picture turns the card over, shows it full screen, or takes a photo of yours. A card you have none of can be added or wanted there.

**Editing many cards at once.** Press **Select** (or long-press a card). A tap selects a whole stack; − and + on it select fewer or more. **Select spares** picks the copies past a playset of each card (4 in most games, 3 in Yu-Gi-Oh!, Flesh and Blood, Star Wars: Unlimited and Riftbound). A bar at the bottom says how many are picked and what they are worth, and holds everything you can do with them, the same on Cards, in a container and in the pile not put away:

- **Put in…** files them in a container, or takes them out of one.
- **Add to deck**, **Add to list**, **For trade**, **Sell**, **Export** and **Delete**.
- **Edit** changes any field on all of them, and only what you fill in: tags, condition, finish, language, what you paid, a note, for trade, favorite. What you paid can be a price each, or one total shared by what each card is worth or evenly. **More to change** has grading, worth, date added, signed/altered/misprint/proxy, and another printing of the same card. It says how many cards will change and which will be skipped, such as a finish a game doesn't have.
- **From an opened pack…**, when you have opened one: says which pack the cards came from, and shares its cost out among them.

**Undo.** Every edit, bulk or single, can be undone from its toast. Undo puts each field back unless that copy has been changed again since. A card's history is under **More**.

**Selling.** **Sell** (under **More** in an opened card, and in the bar when cards are selected) records a sale: the copies leave your collection, and the sale is kept under **Trades → Sales** with an optional buyer, the day, what it fetched, what you had paid and the profit. Give one price for all, which is shared out by what each copy is worth, or a price for each. The day is today unless you pick an earlier one. **Realized Gain** on Home is what your sales fetched less what the copies cost; a copy sold with no price paid counts in full. Undo, or restoring the copies from the trash, takes them back out of the sale.

**Tags.** The **+** beside **Tags** at the side of Cards makes a tag, and is where tags are renamed, recoloured and deleted. Pressing a tag shows its cards. Tag cards from an opened card or with **Edit**. A tag can be shared: with sharing on (Settings), it gets a public link listing just those cards.

**Views.** Gallery, list or **table**. In the table you press a cell to change it: finish, condition, container, quantity, price paid, notes. Press a heading to sort. **Columns** chooses what it shows, and **Export these** saves the cards you are looking at. Prices in it are for one copy. Cards remembers its filters, sort and view. With a filter on, **Save as a view** gives it a name and a place at the side; saved views sync between your devices.

**Keys.** On a page of cards the arrows go from card to card, Enter opens one and Space selects it. In your own cards `+` and `−` add or take away a copy, and Delete moves the card to the trash. `?` lists every key.

**Finding cards.** **Filter** opens one list with everything your cards can be narrowed down by. Type in it: `foil`, `over $20`, the name of a set, a tag or a binder, and Enter takes the first answer. Or open a filter in the list to see its values, with how many of your cards have each. What is on shows as chips above the cards, and pressing a chip takes it off. Sorts include condition, price paid and gain. The same box also takes search terms, in every game:

| Term | Finds |
| --- | --- |
| `cond:lp`, `cond>=lp`, `cond<nm` | A condition, or better / worse than one (nm, lp, mp, hp, dmg) |
| `finish:foil`, `finish:reverse`, `finish:etched` | One finish (normal, foil, reverse, etched, 1st, promo) |
| `is:foil`, `is:trade`, `is:fav`, `is:graded`, `is:proxy`, `is:signed`, `is:unsorted` | Copies marked that way (also altered, misprint, filed, etched, reverse, 1st) |
| `qty>=4` | Stacks of at least four copies |
| `paid>5`, `value<1`, `gain>10` | Price paid, value, or value less price paid |
| `note:signed`, `tag:"trade box"`, `box:binder` | Text in the notes, a tag, or text in the container's name |
| `added>=2026-01-01`, `added<30d` | Added on or after a date, or within the last 30 days (d, w, m, y) |

Terms combine (`cond<nm is:trade`), `-` negates one (`-is:graded`), and `or` and parentheses work as on Scryfall. Magic's own Scryfall terms (`t:creature c:g cmc<=3`) still work for Magic cards.

**Value.** A copy is valued at its finish's market price. By default a played copy is worth a share of the Near Mint price (Lightly Played 85%, Moderately Played 75%, Heavily Played 60%, Damaged 40%), and a proxy is worth nothing. A card added without a price paid is recorded at that day's value, so its gain starts at zero. **Settings → Valuation** turns either off and sets how much each condition takes off the Near Mint price.

### When you delete something

It's gone at once, and the message at the bottom has **Undo** for 12 seconds. After that it's in **Cards → Trash** for 30 days: cards, and also decks, lists, notes, tags, saved views, containers, pages, sealed purchases, people you trade with, notification channels and binder artwork. **Put back** returns it with everything that was in it. Cards go back to their slot, unless you've put them somewhere else since. If another list or container took its name meanwhile, it comes back with a 2 behind it.

Bindarr asks first only where there's no way back: deleting from the trash, putting a backup back, deleting an account, and making new share links or keys.

### Without a connection

At a show with no signal, or with your server switched off, go on as usual. Bindarr shows the cards, decks and containers this device last loaded, and keeps the changes you make: one more or one fewer of a card you have, moving cards to a container, condition, finish, notes and tags, trade and favorite, deleting copies, the counts in a deck, and the wishlist.

The bar under the tabs says how many are waiting. Press it to see them and take any of them back. They are sent in the order you made them as soon as your server answers, each exactly once, even if the connection breaks off in the middle. If something can't be done any more, because the card was deleted on another device or the binder is full, it stays on that list with the reason.

What has to wait: prices, cards you don't have yet, trades, moving a card by hand within a container, and deleting decks or containers. Bindarr says so and changes nothing.

Waiting changes are kept in that browser or app only. Log out, and they are sent when you log in there again; clear the browser's data, and they are gone. Open the pages you'll want once before you leave. The phone app connected to a server keeps your changes too, but shows your cards only as long as it stays open.

## Importing and exporting

**Importing.** **+ Add → A file or a pasted list** opens a page for it (`/import`). Drop a file there, choose one, or paste the text. It reads:

- a CSV from Moxfield, Archidekt, Deckbox, ManaBox, CardSphere, DeckStats, TappedOut, Dragon Shield, TCGplayer, Dreamborn.ink (Lorcana) or TCG Collector;
- a ManaBox `.txt` export or other decklist text, or a plain list of names (`1 Sol Ring`, `4 Lightning Bolt (LEA)`), of any game;
- Bindarr's own CSV or JSON.

The app a CSV came from is recognised by its header row, and **Change** picks another. TCG Collector files are never recognised, so pick it there. A CSV Bindarr doesn't recognise asks which column is which, and **Choose columns…** remaps any CSV; a name column alone is enough. Semicolon- and tab-separated files work too. A Scryfall ID picks the exact printing. A list that doesn't say which game it is of, as TCGplayer's don't, is read as the game you are in. If hardly any of it is found, the page asks whether it is of another one.

Nothing goes in until you have seen what was found: how many cards, how many came with an earlier import, and how many lines need a look. Such a line says what is off (spelled differently, no such number, not in that set) and shows the card it could be. **Yes** takes it, **Another** picks a different one or searches, and **Yes to all** takes every card shown. Lines without an answer stay out, and **Save them as a file** keeps them, to correct and bring in again. A Magic card named without its number gets its usual printing; those are listed under a heading of their own, where each can be changed or left out.

**Where do they go?** puts the cards in one of your containers, or, for a file that names them (ManaBox's binders, Bindarr's own exports), where the file says, and makes the containers you don't have yet. Copies that came with an earlier import are skipped, so the same file can be brought in again when it has grown; untick that to add them once more. **Undo** takes a whole import back, the containers it made included. Copies with no price paid get that day's value (see **Value** above), except from Bindarr's own files, where a blank price stays blank.

**Bindarr's own CSV and JSON** carry everything about a copy: notes, for trade, favorite, grading and cert number, your own value, the signed/altered/misprint/proxy marks, its finish and its tags. They import back the same, creating any tags you don't have.

**Exporting.** Settings has **Export CSV**, **Export JSON** and **Export full backup**. **Export for another app** writes the import layout of Moxfield, Archidekt, Deckbox or ManaBox (Magic cards only), TCGplayer or Dragon Shield, one line per identical set of copies. In the collection, **Export shown** downloads just the cards on screen.

**Put a backup back**, on the same Settings screen, restores a full backup made with **Export full backup** (see [Backups](backups.md)).

## Decks

**Decks** shows each deck with three of its cards, its value and where it stands, from what you own: **Ready to play** (with where it is kept, if it is all in one place), how many cards it is short (**Want them** puts them on your wishlist), **Not finished**, or **Out since** a date, with **It's back**. **Find or sort** searches them and filters by that status.

**New deck** asks for a name, the rules and the size, and starts from nothing, a pasted list or a ready-made deck. **Paste a list** reads a plain list or a ManaBox export and says, before the deck is made, how many of its cards you have, which are missing and about what they cost, and can put those on your wishlist.

In a deck, **Find a card** looks through your own cards (turn **Only mine** off to search every card) and **Put in** adds to the board that is open. Decks are checked against the format's rules: size, copy limits, Commander colour identity, and each game's own rules; **Is it ready?** lists what is wrong. A Magic list can keep tokens, which don't count toward the deck. The deck's menu has its name, rules and size, its cover card and label, **Any printing counts**, where its cards are, pasting a list into it, adding the whole deck to your collection, copying it and deleting it.

**Sideboards.** Magic, Yu-Gi-Oh! (its Side Deck), Star Wars: Unlimited and Riftbound decks have a **Sideboard** under the main list, with its own count ("60 + 15"). A card's menu moves one copy between the deck and the sideboard, and new cards go to whichever of the two is open. The sideboard never counts toward the deck's size or its charts, but copy limits count both together. **Is it ready?** warns when a sideboard is over its format's limit: 15 in Magic constructed, 15 in Yu-Gi-Oh!, 10 in Star Wars: Unlimited Premier and Riftbound Constructed. A Commander or Brawl deck's sideboard holds only its companion. Casual formats have no limit, and games without sideboards don't offer one.

Imported lists keep their sideboard. Bindarr reads `Sideboard`, `//SIDEBOARD`, `[SIDEBOARD]`, `SIDEBOARD:` and `Sideboard (15)` headings, MTGO's `SB: 2 Card` lines, Archidekt's `[Sideboard]` tags, and MTG Arena's `Deck`, `Commander` and `Companion` headings. A blank line alone doesn't start a sideboard, and a Maybeboard is left out of the deck. Exports write the sideboard as its own section after a blank line, the way MTG Arena, Moxfield and MTGO read it back.

**Take it out** lists a deck's cards, its sideboard's included, by the binder or box they are in; tick them off and press **I have it all** to hold those copies for the deck. **It's back** gives the same list to put them away. A copy that another deck holds is flagged with that deck's name. The missing cards and **Add to collection** count the sideboard too.

## Binders and boxes

**Storage** shows every binder and box: how full it is, what it is worth and how it is kept. Press one to open it. **New binder or box** makes another: what it is, its name and size, how it stays sorted and what goes in it, on one form. A new binder keeps each card in its pocket.

- **Put them away:** cards in no container are counted at the top. **Put them away** goes through them one at a time and shows the page and pocket, or the row and the cards on either side. Press **It's in** once the card is there, **Skip**, or **Put it somewhere else**. **Put all away at once** files the rest without asking, and can be undone. **Look through them** lists them instead.
- **A binder** opens two pages at a time, or one: **Binder menu** has that, all cards at once, its settings, artwork and lock. In a binder that keeps a pocket for each number of a set, an empty pocket says which card it waits for.
- **A box** shows every row as a strip, colored by type, with its sets marked. Press a set, or drag along a row, and its cards are below, side by side. **Box menu** has **Flip through**, to go through them as you would in the box.

- **One game or several:** a new container takes only cards of the game you're in. **Let other games in**, when you create it or later in **Settings**, in its menu, opens it to all of them; cards of the other games are faint in it then, and each keeps its place.
- **Pockets or sorting:** a binder either keeps each card in its pocket or sorts automatically. Keeping pockets (what new binders do): a new card takes the next empty pocket, and nothing already filed moves. Sorting: cards stay in the order you choose, so a new card can move others to another pocket. Choose when you create the binder, or later in **Settings**, in its menu; binders made before this choice stay as they were.
- **Arrange by hand:** in a binder that keeps pockets, press **Arrange**, then drag cards that aren't put away into pockets, between pockets (an occupied pocket swaps), or back out. On a phone, tap the card, then the pocket.
- **Into this one:** **Not put away**, on an open container, lists those cards beside it. **Put them away** there files the ones that fit into this container, one at a time or all at once, and remembers which you chose.
- **Pages and rows:** the menu button on a binder page or box row holds what you can do to it: add pages beside it, rename it, choose which cards go in it, change its size, lock it, move or remove it. A small lock marks a locked page.
- **Import a box from ManaBox:** **Import from ManaBox** turns a ManaBox `.txt` export into a box, filing the cards you have that aren't put away.
- **Binder artwork:** open a page and choose **Artwork** to lay your own picture across its pockets. **Print** produces the inserts at real size, with cut marks. Print at 100% with *Fit to page* off, and check the 50 mm test line.

Deleted cards stay in the **Trash**, at the side of Cards, for 30 days, and restoring one puts it back in its old pocket.

## Sealed product

**Sealed** tracks purchases unit by unit, so opening one box doesn't mark its twin as opened. The list shows each purchase with what is still sealed, what you paid, what one is worth now and the difference. **Filter** searches and narrows it, and switches between the table and pictures; **Select** (or a long press) shares several at once. A purchase has a page of its own.

- **Open one:** a product with a list of contents adds its cards. Anything else opens the scanner, and the cards you add there are recorded as out of that box, with its price shared over them. **Stop**, or leaving the scanner, ends that. **Link cards** does the same for cards you already have, by value or evenly.
- **Sell one** records a sale of a sealed unit under **Trades**.
- **What's in one** lists the cards always in a product and the products inside it. The list is shared across the server, and only its creator or an admin can edit it.
- **Came out of** says a purchase was inside an opened unit of another, whose price is then shared with it.
- **Sharing:** with **Anyone here can open one**, the first person to open a unit claims it and gets its contents.
- **Value:** market value is tracked separately from what you paid, and only unopened units count toward it. Catalog-linked products can refresh their value from TCGplayer data.
- **Currency:** what you paid and a value you typed are shown in your chosen currency (**Settings**) as they are, never converted. A value refreshed from TCGplayer is in US dollars and is converted at the day's rate; without a rate it stays in dollars, and the total lists the two amounts instead of adding them.

Magic and Lorcana sealed prices are off by default: turn them on under **People and server → Instance Settings**.

## Trades and gifts

**Trades** opens with what waits for your answer and what waits for theirs. Each offer says what they want, what for, and how far ahead or behind you would be by today's prices, and **Look** opens it with both sides in full: accept it, change it and send it back, or decline. An offer of yours can be taken back until it is answered. Prices are the ones you see everywhere else in Bindarr. When a card has none, the page says so instead of calling the trade fair.

**New trade** is one form for all of it. Choose who with, then a swap, a gift or a sale, then the cards. Somebody on your Bindarr gets it as an offer, and nothing moves until they say yes (each member turns trade offers on under **Settings**). For somebody who isn't on Bindarr it is written down as done: what you give leaves your collection and what you get joins it. A trade with a member that has already happened can be written down too, and they confirm it.

Beside the offers is **your trade binder**, the cards you marked for trade, and **People**, everyone you trade with. Press a name to start a trade with them. **Finished** keeps the trades that are over, and **Sales** what you sold (see [Selling](#managing-your-collection)).

A trade can hold cards of several games: the pickers show those of the game you're in, and **Everything** shows the rest. They show how many items match. They draw only the ones on screen, so your browser's own page search finds only those: use the search box above the list.

## Settings

**Look** comes first. Every game has a look of its own, and Bindarr changes to it with the game you're in: **Match the game**. Any game can have another game's look, or a plain one. **Keep it plain** is light, dark or like your device, with a touch of the game's color, and **One look for all** is one of the thirteen, whichever game you're in. All games is always plain, unless you chose one look for all. The look follows your account. The size of the text, **Less movement** and the language are below it, and belong to the device.

**Games** and **Prices** (the currency, and how cards are valued) come next. The list of sections beside the page, or the **Sections** button on a phone, jumps to the rest, and each has its own address, for example `/settings#backup`.

## Friends

The **Feed** tab shows what your friends add to their collections, and shows them what you add. On a server with several accounts it's on for everybody, and each of them can turn it off; otherwise it's off until you turn it on. Once it's on, Bindarr opens on it. People on the same server can add each other straight away. Friends can be on this server, on a Bindarr of their own, or on a phone. Press your own name there to add a profile picture. **Feed** in **Settings → Look** turns all of it off. See [Friends](friends.md).

## API access

Create a key under **Settings → API Keys** and send it as a bearer token:

```bash
curl -H "Authorization: Bearer <key>" http://localhost:3001/api/stats/networth
```

```json
{ "totalValue": 4210.55, "totalSpent": 2980.00, "gain": 1230.55, "gainPct": 41.3,
  "totalCards": 812, "uniqueEntries": 604,
  "byGame": { "pokemon": { "cards": 500, "value": 3100.20 }, "mtg": { "cards": 312, "value": 1110.35 } },
  "currencies": ["USD"], "asOf": "2026-08-17T17:55:40.898Z" }
```

Keys are read-only: anything but `GET` is refused, and so is every admin endpoint. `?game=pokemon` narrows the figures. `realizedGain`, `proceeds` and `soldCount` report what sold copies fetched. `/api/stats` returns the whole dashboard (its `summary.realized` holds the same) and `/api/collection` every card. More than one entry in `currencies` means the total adds prices quoted in different currencies. Revoking a key takes effect immediately.
