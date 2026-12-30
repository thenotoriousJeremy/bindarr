// The hosts card art is loaded from, straight from each provider's CDN (the URLs
// are whatever the provider's API returned):
//
//   pokemontcg.io      images.pokemontcg.io, and images.scrydex.com for its newer sets
//   TCGdex             assets.tcgdex.net
//   Scryfall           cards.scryfall.io, svgs.scryfall.io (set icons), and
//                      c1/img.scryfall.com, still in rows cached years ago
//   Lorcast            cards.lorcast.io
//   pokemontcgapi.com  media.rarebit.app
//   Riftbound          cmsassets.rgpub.io
//   MarvelCDB          marvelcdb.com
//   TCGCSV / TCGplayer sealed products tcgplayer-cdn.tcgplayer.com
//
// Read by the page's Content-Security-Policy (server.js), and by the friends feed,
// which takes no picture from anywhere else (friends/cards.js).
'use strict';

const IMAGE_HOSTS = [
  'https://images.pokemontcg.io', 'https://images.scrydex.com', 'https://assets.tcgdex.net',
  'https://cards.scryfall.io', 'https://svgs.scryfall.io', 'https://c1.scryfall.com', 'https://img.scryfall.com',
  'https://cards.lorcast.io', 'https://media.rarebit.app', 'https://cmsassets.rgpub.io',
  'https://marvelcdb.com', 'https://tcgplayer-cdn.tcgplayer.com',
];

// The page alone also loads Cyberpunk TCG's set symbols (shared/games.json setSymbols).
// Anyone can put a picture on that host, so it is only the publisher's own folder, and
// not for the friends feed.
const PAGE_IMAGE_SOURCES = [...IMAGE_HOSTS, 'https://images.ctfassets.net/udihssg1zwbu/'];

module.exports = { IMAGE_HOSTS, PAGE_IMAGE_SOURCES };
