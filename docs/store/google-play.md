# Google Play: what to enter

What the forms in Play Console ask, with answers that match the code and the
[privacy policy](../../PRIVACY.md). Nothing here was read from Play Console, so compare it with
what is saved there. The text for reviewers is in [App review](app-review.md#google-play).

## App content

| Form | Answer |
| --- | --- |
| Privacy policy | `https://bindarr.dev/privacy/` |
| Ads | No |
| App access | The demo, see [App review](app-review.md#google-play) |
| Target audience | 13 and older. Not directed at children |
| User-generated content (content rating) | Users can interact and share content: yes. It's moderated: posts and trade offers can be reported, people blocked, and some words are filtered |
| Shares the user's location | No |
| Digital purchases, gambling, loot boxes | No |
| Government app, financial features, health, news | None |

## Data safety

**Does the app collect or share user data?** Yes. Google counts anything sent off the device, also to a server the user runs. Data in the app without a server stays on the phone, except what the user sends to friends.

| Question | Answer |
| --- | --- |
| Encrypted in transit | Yes. The app refuses plain HTTP |
| Account creation | Username and password; single sign-on where a server has it |
| Address for deleting an account | `https://bindarr.dev/docs/delete-account/` |
| Address for deleting some data | The same page |

| Data type | Collected | Shared | Optional | Why |
| --- | --- | --- | --- | --- |
| Name (what friends see) | Yes | No, the user sends it to people they picked | Yes | App functionality |
| User IDs (username) | Yes | No | No with a server, unused without | App functionality, account management |
| Photos (profile picture, binder artwork, card pictures) | Yes | No, as above | Yes | App functionality |
| Photos (scanning with a server) | Yes, processed for that request and not kept | No | Yes | App functionality |
| Other user-generated content (collection, notes, posts, trade offers) | Yes | No, as above | No with a server | App functionality |
| Purchase history (what was paid for cards) | Yes, if typed in | No | Yes | App functionality |
| In-app search history | Yes, processed for that request and not kept | No | No | App functionality |
| Crash logs, diagnostics, device IDs, location, contacts | No | No | | |

Posts to friends on other servers are end-to-end encrypted, which Google leaves out of the form. They're in the table anyway, because friends on one server read them from its database.

## Limits to watch

- **Sign-in on a new phone:** from April 2027 Google asks apps with a login to restore it with Restore Credentials. Not built yet.
- **Code size:** from February 15, 2027, an app with more than 10 MB of DEX has to be at least 25% optimized, shrunk and obfuscated each. The release build goes through R8 to stay under 10 MB, and `.github/scripts/check-apk.py` stops a build that's over. It also checks that libraries load on 16 KB memory pages.
- **Closed test:** a personal developer account made after November 13, 2023 needs 12 testers for 14 days in a row before the app can go public. Play Console says whether yours does.
- **Updates:** the app doesn't offer its own. Play doesn't allow an app to update itself from somewhere else.
