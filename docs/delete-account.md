# Delete your account or data

Bindarr has no central service. Your account and collection are on the server you log in to, or on your phone if you use the app without a server. The developer has no copy.

- [On a server](#on-a-server)
- [In the app without a server](#in-the-app-without-a-server)
- [Part of your data](#part-of-your-data)
- [What stays](#what-stays)

## On a server

1. Log in, in the app or in a browser.
2. Open **Settings → Delete account**.
3. Enter your password, or your username if you log in with single sign-on.
4. Click **Delete account** and confirm.

This deletes the account right away, with your cards, binders, decks, lists, notes, settings, posts and profile picture. You can't undo it. Sealed products of yours that other users have claimed are deleted for them too, so tell them first. To keep your collection, export it first under **Settings → Backup and export**.

If you can't log in, or Settings has no **Delete account** because the server is on version 2.2.0 or older, ask the person who runs the server. An admin can delete your account under **Admin → Users**. The developer can't, because every server belongs to someone else.

If you're the only admin, make someone else an admin first. If you're the only user, you can delete your account, and the server is then ready to be set up again.

## In the app without a server

Everything is on the phone, and there's no account. Uninstall the app, or on Android clear its data under **Settings → Apps → Bindarr → Storage**. Friends keep what you posted, so if you want that gone, first use **Delete all my posts** (below) and leave the app open until your friends' Bindarrs have connected. If your phone's backup is on, delete Bindarr's backup in your iCloud or Google account too.

**Leave demo** deletes the demo's data.

## Part of your data

You don't have to delete the account to delete some of it:

- **Cards, binders and decks:** delete them, then empty the trash. Otherwise they're deleted after 30 days.
- **Posts:** **Feed → Settings → Delete all my posts** deletes them for your friends too.
- **Name and picture:** change them on your profile.

## What stays

- **On version 2.2.0 or older**, all custom cards you made stay, and friends' servers aren't told. The points below are for newer versions.
- **Custom cards you made** stay if someone else on the server has a copy. Your name is taken off them. The rest are deleted, with their pictures.
- **Backups the server made earlier** still hold your data until newer ones replace them. By default a server keeps the last 10 daily backups, and 3 from before upgrades.
- **Friends on other servers and phones:** your Bindarr tells the ones it can reach to delete your posts. The others keep them until they're 90 days old, and your name and picture until they remove you. To be sure, delete all your posts a few days before you delete the account.
- **Contents you filled in for sealed products** stay for everyone on the server, without your name.
- **Changes you made in someone else's collection** stay in its history, with your username.
- **Reports about you** stay with the server's admins until they clear them.
- **Trades with other users of the server** stay in their history, with your username at the time.

Questions: <support@bindarr.dev>
