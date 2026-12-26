# Backups

Everything is in one SQLite file (`DB_PATH`, in the `bindarr-data` volume under Docker). Binder artwork is in `binder-art/` beside it.

## Automatic backups

Bindarr backs up the database every 24 hours while running, into `backups/` next to it, and keeps the last 10. Each backup is checked before it's kept. **Admin → Backups** lists them, and **Back up now** creates one. `BACKUP_DIR`, `BACKUP_INTERVAL_HOURS` and `BACKUP_KEEP_LAST` change where, how often and how many.

Before an upgrade changes the database schema, Bindarr also saves `pre-migration-bindarr-<old>-to-<new>-<time>.bak` (the newest 3 are kept). To roll an upgrade back, restore that file and run the older release.

## Unused cards are left out

Bindarr remembers every card it has ever looked up. A regular backup, automatic or taken from the admin page, leaves out the Magic, Pokémon (TCGdex) and Lorcana cards that nothing of yours refers to, with their price history; they are looked up again when you next search for them. Every card in a collection, deck, list, trade, the trash or the card history stays, as does any card with art you added, any card entered by hand and every card of the other games. Your live database is not changed. If the smaller copy can't be made or doesn't pass its checks, for instance on a nearly full disk, the full copy is stored instead. Backups taken before an upgrade are always full copies.

The smaller copy is only attempted while the disk has at least three times the full copy's size still free.

After restoring such a backup, a scan limited to certain sets only recognizes the cards that were kept. Opening a set's page under **Sets** brings the rest of that set back; a scan catalog built on your own server fetches them all at its next weekly update.

## Old prices

Bindarr keeps every price change for 90 days, then the last price of each week, and always a card's first price. Removing old prices can't be undone, so it happens only straight after an automatic backup has been checked and saved. If backups are off or fail, and in the phone app without a server, every price is kept. `PRICE_HISTORY_DAILY_DAYS` changes the number of days; `0` keeps every price.

The space freed is used again by new data. The database file itself doesn't shrink.

The first start after upgrading to this version rewrites the price history so it takes less room. The server doesn't answer until that is done (seconds, or minutes on a very large database), and needs free disk space about the size of the database.

## A copy off the server

Stop the container first, so the database is fully written to one file:

```bash
docker stop bindarr
docker run --rm -v bindarr-data:/data -v "$PWD":/backup alpine cp /data/bindarr.db /backup/
docker start bindarr
```

To restore, copy the file back into the volume with the container stopped.

## Account backups

Each user can export their own account under **Settings → Backup and export → Export full backup**: cards and where each copy is, decks, notes, sealed products, and trades and sales with people outside Bindarr. **Restore a backup** restores it on this server or another one, replaces everything in the account and empties its trash. It's also how a collection moves from the phone app to a server. Trades between users of the same server aren't included, because they belong to both accounts.

Binder page artwork is in the file too, up to 48 MB of pictures. On the same server, pictures over that are kept. The phone app doesn't keep artwork. The server's own database backups don't include it: copy `binder-art/` as well.

If you use [Friends](friends.md), the file has them too, with your posts and your trades with them. It also has the key your friends know you by. Anyone with the file can post as you, so keep it safe.

## Lost the admin password

```bash
docker exec -it bindarr node scripts/reset-password.js admin
```

It prints a new random password (or set `-e NEW_PASSWORD=...`), logs that account out everywhere, and works for any username. Outside Docker, run `node scripts/reset-password.js <username>` in `backend/`. `DEFAULT_ADMIN_PASSWORD` doesn't change an existing account.
