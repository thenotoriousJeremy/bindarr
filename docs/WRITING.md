# Writing for Bindarr

How the English texts are written: buttons, labels, messages and these docs. Follow it when you change `frontend/src/locales/en.json` or an error the server sends. For other languages, see [Translating](TRANSLATING.md).

- [Rules](#rules)
- [One word for each thing](#one-word-for-each-thing)
- [Symbols](#symbols)
- [Punctuation](#punctuation)
- [Before you commit](#before-you-commit)

## Rules

**Try a label first.** Add a sentence only for something people can't see: a limit, a cost, a format, who can see it, or that it can't be undone.

| Don't | Do |
| --- | --- |
| No notes yet. Create one to jot down wishlist ideas, deals, or trade plans. | No notes yet |
| Browse this collector's catalog library. | *(nothing)* |

**One thought per text.** If deleting a sentence changes nothing for the reader, delete it.

| Don't | Do |
| --- | --- |
| You have no container yet. Make one for each binder or box you keep cards in, and Bindarr shows where every card is. | Add your binders and boxes to keep track of where each card is |

**Say what it is.** Skip "not X but Y", "rather than" and "instead of guessing".

| Don't | Do |
| --- | --- |
| A stand-in, not the real card: worth nothing in every total. | Not a real card, so it doesn't count toward your totals |

**Use the words other apps use:** Delete, Restore, Undo, Cancel, Edit, Create, Duplicate, Export. Use contractions and US spelling.

| Don't | Do |
| --- | --- |
| Go on as usual. Your changes are kept here and sent when you're back. | Changes sync when you're back online |

**Errors say what didn't work and what to do next.** Start with "Couldn't" or "Can't". Leave out "failed", "error", "invalid", "please" and exclamation marks.

| Don't | Do |
| --- | --- |
| Access denied. Administrator privileges required. | Only admins can do this |
| Failed to load sets. | Couldn't load the sets |

**Confirmations are the thing and what happened to it:** "Deck deleted", "12 cards added to 151 Binder".

**Don't sell.** No taglines, no "simply" or "easily", no reasons why a feature is good.

## One word for each thing

| Use | For | Not |
| --- | --- | --- |
| binder or box | Anything that holds cards, when you can't name which | container, location, place |
| Storage | The page, and the field that says where a copy is | location |
| page, pocket | A place in a binder | compartment, slot |
| row, spot | A place in a box | compartment, slot |
| Unsorted | Copies that aren't in a binder or box | not put away, unfiled |
| Put away | Giving a card its place | file, sort in |
| Allowed cards | What a binder, box or page takes | rules, restrictions |
| take out, put back | A deck's cards leaving storage and returning | check out, in play, pull |
| pulled | Cards you opened from a sealed product | |
| pack | A product you add whole, such as a Marvel Champions hero pack. One with random cards is a booster pack. | expansion |
| card, copy | The card, and each one of it you have | entry, item |
| printing | One release of a card: its set and number | version |
| finish | Normal, Foil, Holo | printing |
| graded card, slab | A card in a grader's case | certified |
| Price, Value | What one card sells for, and what several add up to | worth |
| Paid, Price paid | What you gave for it | cost, spent |
| Custom value | A value you set yourself | |
| Max price | The most you'd pay | up to, target |
| Owned, Missing | Whether you have it | have, need |
| wishlist | The list of cards you want | wants, wanted |
| for trade | Cards you'd trade away | up for trade |
| offer | A trade that waits for an answer | request, proposal |
| user | Someone with an account on the server | member, trainer |
| friend | Someone you added on the feed | |
| server | The Bindarr people connect to | instance, install |
| Admin | The page for running the server | People and server |
| Appearance, theme | The settings page, and one of the 13 designs | look |
| picture | A card's or a person's picture | image, artwork |
| scan catalog | The file the scanner compares cards with | index |
| Delete | To the trash, for 30 days | remove |
| Delete forever | Gone | purge |
| Remove | Off a list or out of a deck. The card stays yours. | delete |
| Log in, Log out | | sign in |

## Symbols

Use a symbol when it's shorter and everyone knows it. Buttons that do something, and anything in the menus, keep their words.

| Write | For |
| --- | --- |
| `×4` | copies |
| `#25` | a card's number, nothing else |
| `17/165` | progress, or cards out of a total |
| `+$12`, `−$3`, `+4.1%` | gains and losses, with a real minus sign |
| `≥`, `≤`, `>`, `<` | comparisons |
| `→` | a path (Settings → Appearance) or a direction (Low → high) |
| `·` | between short facts: 143 cards · $310 |
| `A → Z` | alphabetical order |

Icons come from lucide. Don't type `✔`, `▶`, `♥` or `⚠` into a text. A button with only an icon needs an `aria-label`, and a price that went down needs its minus sign as well as its color.

The heart always means the wishlist. The list with check marks means a list.

## Punctuation

- One sentence or a fragment has no period. Two sentences have both.
- Sentence case everywhere: "Backup and export".
- No dashes or semicolons between thoughts. Write two sentences.
- Straight quotes. `…` is one character.
- A colon only goes before a list or a value.

## Before you commit

```bash
cd frontend && npm run check:locales
```

If you change an English text, translations a machine wrote for it are marked as out of date. They still work. To translate them again, see [Texts a machine wrote](TRANSLATING.md#texts-a-machine-wrote).

Tests look for some of these texts, so run `npm test` too.
