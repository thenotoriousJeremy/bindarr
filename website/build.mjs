// Builds bindarr.dev into dist/: the home page, and the docs from the repository's Markdown.
// The demo is the app's own build; .github/workflows/website.yml puts it into dist/demo.
//
//   npm run build     and stop on a link to a page, a heading or a file that isn't there
//   npm start         the same, then serve it on http://localhost:4173
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const OUT = path.join(HERE, 'dist');
const SITE = 'https://bindarr.dev';
const CODE = 'https://github.com/thenotoriousJeremy/bindarr/blob/main/';

// The pages made from Markdown. Their titles are their first headings, and what they cover
// comes from the table in the README. Every other file a page links to opens on GitHub.
// `name` and `about` are what a search engine shows: they have to make sense without the site
// around them, and longer ones get cut off (60 characters with " · Bindarr", and 160).
const PAGES = [
  { file: 'docs/install.md', url: '/docs/install/',
    name: 'Install with Docker or on Windows, Mac or Linux',
    about: 'How to install Bindarr with Docker, on Unraid, from a download for Windows, macOS or Linux, or as an app on Android and iPhone.' },
  { file: 'docs/using-bindarr.md', url: '/docs/using-bindarr/',
    name: 'Guide to your card collection, binders and decks',
    about: 'How to add, import and find cards in Bindarr, put them in binders and boxes, build decks, and keep track of sealed products and trades.' },
  { file: 'docs/scanning.md', url: '/docs/scanning/',
    name: 'Scan Pokémon, Magic and other trading cards',
    about: 'How to scan trading cards with your camera in Bindarr: download the scanner and a catalog for each game, set up the camera, and add cards as you go.' },
  { file: 'docs/card-data.md', url: '/docs/card-data/',
    name: 'Card data and prices for Pokémon, Magic and more',
    about: 'Where Bindarr gets cards and prices for each game: TCGplayer, Cardmarket, Scryfall, TCGdex and others, how often prices update, and values for graded cards.' },
  { file: 'docs/friends.md', url: '/docs/friends/',
    name: 'Share your card collection and trade with friends',
    about: 'How to add friends in Bindarr, on your server or their own, see the cards they add, share binders and boxes, and offer trades.' },
  { file: 'docs/backups.md', url: '/docs/backups/',
    name: 'Back up and restore your card collection',
    about: 'How Bindarr backs up your card collection, how to restore it, and how to reset a password.' },
  { file: 'docs/configuration.md', url: '/docs/configuration/',
    name: 'Server settings, reverse proxy and single sign-on',
    about: 'Every environment variable of a Bindarr server, and how to set up HTTPS, a reverse proxy and single sign-on with OpenID Connect.' },
  { file: 'docs/delete-account.md', url: '/docs/delete-account/',
    name: 'Delete your Bindarr account or data',
    about: 'How to delete your Bindarr account and everything in it, on a server or in the phone app, and what backups and friends can still have.' },
  { file: 'PRIVACY.md', url: '/privacy/' },
  { file: 'TERMS.md', url: '/terms/' },
];

const text = async (file) => (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const fill = (html, values) => html.replace(/\{\{(\w+)\}\}/g, (all, name) => values[name] ?? all);
const problems = [];

// A heading's address, as GitHub makes it, so a link works in both places.
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');

const codeBlock = (code) => `<div class="code"><pre tabindex="0"><code>${escape(code)}</code></pre></div>\n`;

// Where a link in `file` leads on the site.
function target(file, href) {
  if (/^([a-z][a-z0-9+.-]*:|#)/i.test(href)) return href;
  const [to, anchor] = href.split('#');
  const at = path.posix.join(path.posix.dirname(file), to);
  const page = PAGES.find(p => p.file === at);
  if (!page && !existsSync(path.join(ROOT, at))) problems.push(`${file}: no file ${at}`);
  return (page ? page.url : CODE + at) + (anchor ? `#${anchor}` : '');
}

function toHtml(file, markdown) {
  const seen = new Map();
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inside = this.parser.parseInline(tokens);
        const name = slug(plain(inside));
        const n = seen.get(name) ?? 0;
        seen.set(name, n + 1);
        const id = n ? `${name}-${n}` : name;
        const here = depth > 1 ? `<a class="here" href="#${id}" aria-label="Link to this part">#</a>` : '';
        return `<h${depth} id="${id}">${inside}${here}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        return `<a href="${escape(target(file, href))}"${title ? ` title="${escape(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`;
      },
      code({ text: code }) { return codeBlock(code); },
      image({ href }) { problems.push(`${file}: the site has no picture ${href}`); return ''; },
    },
  });
  const html = marked.parse(markdown).replace(/<table>/g, '<div class="table"><table>').replace(/<\/table>/g, '</table></div>');
  return { html, title: plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '') };
}

const readme = await text(path.join(ROOT, 'README.md'));
const covers = new Map([...readme.matchAll(/^\| \[[^\]]+\]\(([^)]+)\) \| (.+) \|$/gm)].map(m => [m[1], m[2]]));
const blocks = [...readme.matchAll(/^```(\w+)\n([\s\S]*?)\n```$/gm)].map(m => ({ language: m[1], code: m[2] }));
const quickStart = (language) => codeBlock(blocks.find(b => b.language === language).code);
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'frontend/package.json'), 'utf8'));

const [layout, header, footer] = await Promise.all(['doc.html', 'header.html', 'footer.html'].map(f => text(path.join(HERE, f))));
const parts = { header, footer };

for (const page of PAGES) {
  Object.assign(page, toHtml(page.file, await text(path.join(ROOT, page.file))), { covers: covers.get(page.file) });
  if (!page.title) problems.push(`${page.file}: no title`);
  if (!page.covers) problems.push(`${page.file}: not in the README's table`);
}
const docs = PAGES.filter(p => p.url.startsWith('/docs/'));
const menu = (url) => docs.map(p => `<li><a href="${p.url}"${p.url === url ? ' aria-current="page"' : ''}>${escape(p.title)}</a></li>`).join('\n');

// What a page is about, for search engines (schema.org).
const data = (...things) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': things }).replace(/</g, '\\u003c')}</script>`;
const crumbs = (page) => ({
  '@type': 'BreadcrumbList',
  itemListElement: [['Bindarr', '/'], ['Docs', '/docs/'], [page.title, page.url]]
    .map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + url })),
});
const doc = (page) => fill(layout, {
  ...parts, name: escape(page.name ?? page.title), description: escape(page.about ?? plain(page.covers)), url: SITE + page.url,
  data: docs.includes(page.of) ? data(crumbs(page)) : '', menu: menu(page.url), body: page.html,
});

const pages = new Map();   // the address of each page -> its HTML
for (const page of PAGES) {
  pages.set(page.url, doc({ ...page, of: page, html: `${page.html}<p class="edit"><a href="${CODE}${page.file}">This page on GitHub</a></p>` }));
}
pages.set('/docs/', doc({
  title: 'Docs', url: '/docs/', name: 'Docs for the trading card collection manager',
  about: 'How to install Bindarr, scan and import trading cards, set up binders and decks, share with friends, and back up your collection.',
  html: `<h1>Docs</h1>\n<ul class="index">${docs.map(p => `<li><a href="${p.url}">${escape(p.title)}</a><p>${p.covers}</p></li>`).join('\n')}</ul>
<p>For developers: <a href="${CODE}PROJECT.md">architecture</a>, <a href="${CODE}MOBILE.md">the phone apps</a>, <a href="${CODE}CONTRIBUTING.md">contributing</a> and <a href="${CODE}docs/TRANSLATING.md">translating</a></p>`,
}));

// What the released version can't do yet is said on the home page until the version after
// this one is out. `until` is the version the note was written for.
const home = (await text(path.join(HERE, 'index.html')))
  .replace(/<!-- after (\S+) -->([\s\S]*?)<!-- end -->/g, (all, until, note) => (version === until ? note : ''));
const about = plain(home.match(/<meta name="description" content="([^"]+)"/)[1]);
const questions = [...home.matchAll(/<dt>([^<]+\?)<\/dt><dd>(.+?)<\/dd>/g)];
if (!questions.length) problems.push('/: no questions for the structured data');
const homeData = data(
  { '@type': 'WebSite', name: 'Bindarr', url: `${SITE}/` },
  {
    '@type': 'SoftwareApplication', name: 'Bindarr', url: `${SITE}/`, description: about, image: `${SITE}/images/og.jpg`,
    applicationCategory: 'UtilitiesApplication', operatingSystem: 'Windows, macOS, Linux, Android, iOS', softwareVersion: version,
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
    license: 'https://opensource.org/license/mit', downloadUrl: 'https://github.com/thenotoriousJeremy/bindarr/releases/latest',
    softwareHelp: `${SITE}/docs/`, sameAs: 'https://github.com/thenotoriousJeremy/bindarr',
  },
  {
    '@type': 'FAQPage',
    mainEntity: questions.map(([, question, answer]) => ({
      '@type': 'Question', name: plain(question),
      acceptedAnswer: { '@type': 'Answer', text: answer.replace(/href="\//g, `href="${SITE}/`) },
    })),
  },
);
pages.set('/', fill(home, { ...parts, data: homeData, compose: quickStart('yaml'), start: quickStart('bash') }));
pages.set('/404.html', fill(await text(path.join(HERE, '404.html')), parts));

// Every link and picture on every page has to lead somewhere.
// riot.txt holds the code by which Riot checks that this website belongs to the people who
// applied for its Riftbound API. Nothing else may be in it.
// google….html does the same for Google Search Console. Google checks it again now and then.
const FILES = ['style.css', 'home.css', 'site.js', 'images', 'riot.txt', 'googlebee592f02eda454a.html'];
const COPIES = [
  ['frontend/public/logo.svg', 'logo.svg'],
  ['frontend/public/icons/apple-touch-icon.png', 'apple-touch-icon.png'],
  ['frontend/public/fonts/outfit-v15-latin.woff2', 'fonts/outfit-v15-latin.woff2'],
  ['frontend/public/fonts/outfit-v15-latin-ext.woff2', 'fonts/outfit-v15-latin-ext.woff2'],
  ['frontend/public/fonts/OFL.txt', 'fonts/OFL.txt'],
];
const there = (at) => at.startsWith('/demo/') || pages.has(at) || COPIES.some(([, to]) => `/${to}` === at)
  || (FILES.includes(at.slice(1).split('/')[0]) && existsSync(path.join(HERE, at)));
for (const [url, html] of pages) {
  const links = [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map(m => m[1]);
  for (const m of html.matchAll(/\ssrcset="([^"]+)"/g)) links.push(...m[1].split(',').map(s => s.trim().split(' ')[0]));
  for (const link of links) {
    if (/^[a-z]+:/i.test(link)) continue;
    const [to, anchor] = plain(link).split('#');
    const at = to || url;
    if (!there(at)) problems.push(`${url}: ${link} leads nowhere`);
    else if (anchor && !(pages.get(at) ?? '').includes(` id="${decodeURIComponent(anchor)}"`)) problems.push(`${url}: ${link} is not on that page`);
  }
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
for (const [url, html] of pages) {
  const file = path.join(OUT, url.endsWith('/') ? `${url}index.html` : url);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, html);
}
for (const name of FILES) await cp(path.join(HERE, name), path.join(OUT, name), { recursive: true });
for (const [from, to] of COPIES) await cp(path.join(ROOT, from), path.join(OUT, to));
await writeFile(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages.keys()].filter(u => u.endsWith('/')).map(u => `<url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
await writeFile(path.join(OUT, 'robots.txt'), `User-agent: *\nDisallow: /demo/\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`${pages.size} pages in ${path.relative(process.cwd(), OUT) || '.'}`);

if (process.argv.includes('--serve')) {
  const { createServer } = await import('node:http');
  const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', woff2: 'font/woff2', json: 'application/json', wasm: 'application/wasm', txt: 'text/plain', xml: 'application/xml' };
  createServer(async (req, res) => {
    const at = decodeURIComponent(new URL(req.url, SITE).pathname);
    const file = path.join(OUT, at.endsWith('/') ? `${at}index.html` : at);
    const found = file.startsWith(OUT + path.sep) && existsSync(file) && path.extname(file);
    res.writeHead(found ? 200 : 404, { 'Content-Type': TYPES[found ? path.extname(file).slice(1) : 'html'] ?? 'application/octet-stream' });
    res.end(await readFile(found ? file : path.join(OUT, '404.html')));
  }).listen(4173, () => console.log('http://localhost:4173'));
}
