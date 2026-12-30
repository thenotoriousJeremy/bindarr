# App review: what to tell Apple and Google

Bindarr connects to a server its user runs, so a reviewer has nothing to sign in to.
The app therefore has a **demo**: **Try the demo** on the sign-in screen opens the whole
app on the phone, filled with sample cards. It needs no account and no server. This page
has the texts to paste. The demo is in versions 2.0 and later.

Before you submit, open the build on a phone, press **Try the demo**, and go through the
steps below once.

## App Store Connect (TestFlight)

**My Apps → Bindarr → TestFlight → Test Information → Beta App Review Information**

- **Sign-in required**: off for the demo alone. To let the reviewer into a server too, turn it on
  and enter the user name and password of an account made for them, on a server they can reach.
  Turn Friends off for that account, or its page lists the server's other members, and
  delete the account after the review. Add the paragraph under [A server to sign in to](#a-server-to-sign-in-to).
- **Contact information**: your own.
- **Review notes**: the text below.

For the App Store itself, the same text goes in the version's **App Review Information →
Notes**, again with **Sign-in required** off.

```text
Bindarr keeps track of a trading card collection. No account is needed to review it.

HOW TO OPEN IT
1. Open the app. The sign-in screen appears.
2. Press the small "Try the demo" link at the bottom of that screen.
3. The full app opens with sample cards, decks, binders and two sample friends. It is not a video or a read-only tour: everything can be changed. An internet connection is needed for card pictures, search and prices.

WHAT TO TRY
- Home: what the collection is worth, over time.
- Cards: open any card for its price history and details.
- The search box at the top: type "pikachu" and press + to add a card.
- Decks: open the "Charizard ex" deck.
- The game's name at the top left: switch to Magic or Lorcana.
- Storage (in the menu at the top right if there is no tab for it): open "151 Binder" to see its pages.
- Feed: posts from two sample friends. Trades has a request you can answer. The "..." menu of a post or a friend has Report and Block.
- Scan (the camera in the search box): the first time, it asks to download the scan data for a game. After that, point the camera at a card. Pictures are read on the device and are not uploaded.
- "Leave demo" at the top deletes the sample data and goes back to the sign-in screen.

ABOUT THE SIGN-IN SCREEN
Bindarr is free, open source software that people host themselves. "My server" is for people who already run their own Bindarr server; accounts are made there, and we run no service and hold no accounts. "This device" uses the same app with no server and starts with an empty collection.

FRIENDS AND WHAT PEOPLE SHARE
Friends is off on a device without a server until the user turns it on, and nobody can post, share or trade before agreeing to the terms of service: https://bindarr.dev/terms/. The terms say what isn't allowed. There is no way to search for strangers: people see posts only from friends. A friend is added with a code, or is somebody on the same private server, where people can add each other unless they turn that off. The one exception is the developer, whose posts anyone can choose to follow. Posts are made from the cards somebody adds. What people can write or add themselves is a name, a profile picture, their own custom cards, and short notes on a shared binder or a trade offer. Offensive words in feed names and notes are refused, and starred out in what friends send. Every friend's post can be hidden or reported, and every friend reported or blocked, from the "..." menu. Without a server, reporting goes to the developer by email. The demo has agreed already. To see the agreement: leave the demo, choose "This device", then open Feed. On a server, reports go to its admin, who can delete posts by the server's own users. The developer's address, also in the app: support@bindarr.dev

ACCOUNTS
An account on a server is deleted in Settings, under Delete account. How it works, and what to do without the app: https://bindarr.dev/docs/delete-account/. Privacy policy and terms are linked on the sign-in screen and under Help.

CARD PICTURES AND PRICES
They come from outside card databases, listed in the privacy policy: https://bindarr.dev/privacy/. Bindarr is independent, sells nothing and has no ads.

A few features only exist when connected to a user's own server and so are not in the demo: public share links, several accounts, and notifications sent by the server.
```

## A server to sign in to

Goes at the end of the review notes when there is an account for the reviewer. Use your
own server's address, and leave the password out: it has its own field.

```text
SIGNING IN TO A SERVER (OPTIONAL)
To see the app connected to a server, open the sign-in screen, choose "My server", enter https://YOUR-SERVER and sign in with the user name and password given above. The account has sample cards from ten games, binders, decks and custom cards. The server belongs to the developer and is for this review.
```

## The reply to Apple

For the message "Guideline 2.1(a) - Information Needed", in App Store Connect, once a
build with the demo is uploaded and the notes above are saved:

```text
Hello,

Thank you for the review. We have added a demonstration mode to the app, in version 2.0.

On the sign-in screen, press the "Try the demo" link at the bottom. It opens the full app with sample content. No user name or password is needed. The steps, and what to try, are in the Beta App Review Information notes.

The sign-in on that screen is for people who host their own Bindarr server. We do not run a service or hold any accounts, which is why there are no credentials to give you.

Kind regards
```

## Google Play

**Play Console → Policy and programs → App content → App access**: choose **All or some
functionality is restricted**, add one instruction named `Demo`, leave the user name and
password empty, tick that no other information is needed if asked, and paste:

```text
No account is needed. On the sign-in screen press the "Try the demo" link at the bottom. The full app opens with sample content, and everything can be changed. "Leave demo" goes back. Signing in to "My server" is only for people who host their own Bindarr server.
```
