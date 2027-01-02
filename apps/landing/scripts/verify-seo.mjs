import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url));
const { JSDOM, VirtualConsole } = require('jsdom');
const base = process.argv[2] || 'http://localhost:3002';
let failures = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`PASS ${name}`);
  } catch (e) {
    failures++;
    console.error(`FAIL ${name}: ${e.message}`);
  }
}
for (const path of [
  '/',
  '/pricing',
  '/contact',
  '/privacy',
  '/terms',
  '/blog',
  '/docs',
])
  await check(path, async () => {
    const r = await fetch(base + path);
    assert.equal(r.status, 200);
    const doc = new JSDOM(await r.text(), {
      virtualConsole: new VirtualConsole(),
    }).window.document;
    // Crawlers and audits read metadata from <head> only: a tag streamed
    // into <body> (rel=canonical above all) is ignored.
    const head = doc.head;
    assert(head.querySelector('title')?.textContent, 'title in <head>');
    assert(
      head.querySelector('meta[name="description"]')?.content,
      'description in <head>',
    );
    assert.equal(head.querySelectorAll('link[rel=canonical]').length, 1);
    assert.equal(
      head.querySelector('link[rel=canonical]').href,
      'https://crystal.design' + (path === '/' ? '/' : path),
    );
    assert.equal(
      new URL(head.querySelector('meta[property="og:url"]').content).href,
      'https://crystal.design' + path,
    );
    assert.equal(
      head.querySelector('meta[property="og:title"]').content,
      doc.title,
    );
    assert.equal(
      head.querySelector('meta[name="twitter:title"]').content,
      doc.title,
    );
    assert.equal(doc.querySelectorAll('h1').length, 1);
    assert(
      !doc.querySelector('meta[name=robots]')?.content.includes('noindex'),
    );
    if (path === '/') {
      const data = [
        ...doc.querySelectorAll('script[type="application/ld+json"]'),
      ].flatMap(
        (x) => JSON.parse(x.textContent)['@graph'] || JSON.parse(x.textContent),
      );
      assert(
        data.some((x) => x['@type'] === 'WebSite' && x.name === 'Crystal'),
      );
      const app = data.find((x) => x['@type'] === 'SoftwareApplication');
      assert(app, 'Missing SoftwareApplication data');
      assert.equal(app.offers?.price, '0');
      // The FAQ data must be the questions the page shows.
      const faq = data.find((x) => x['@type'] === 'FAQPage');
      assert(faq, 'Missing FAQPage data');
      const shown = [...doc.querySelectorAll('#faq h3')].map(
        (x) => x.textContent,
      );
      assert.deepEqual(
        faq.mainEntity.map((q) => q.name),
        shown,
      );
      for (const phrase of [
        'agentic design editor.',
        'Design with an agent',
        'Free, unlimited MCP for your own agents',
      ])
        assert(
          doc.querySelector('main').textContent.includes(phrase),
          `Missing initial HTML: ${phrase}`,
        );
    }
  });
await check('sitemap', async () => {
  const r = await fetch(base + '/sitemap.xml');
  assert.equal(r.status, 200);
  const d = new JSDOM(await r.text(), { contentType: 'text/xml' }).window
    .document;
  const locs = [...d.querySelectorAll('loc')].map((x) => x.textContent);
  // A translated page is listed in every language, its own address each.
  const languages = ['', '/zh', '/hi', '/ja', '/es', '/pt'];
  const unprefixed = (loc) =>
    new URL(loc).pathname.replace(/^\/(zh|hi|ja|es|pt)(?=\/|$)/, '') || '/';
  // Published posts and docs pages are listed too; each must be a real page.
  const contentPages = locs.filter((x) =>
    /^\/(blog|docs)\//.test(unprefixed(x)),
  );
  for (const loc of contentPages) {
    const page = await fetch(base + new URL(loc).pathname);
    assert.equal(page.status, 200, `${loc} is in the sitemap but not served`);
  }
  const translatedPages = ['/pricing', '/contact', '/blog', '/docs'];
  assert.deepEqual(
    locs.filter((x) => !contentPages.includes(x)).sort(),
    [
      ...languages.map((l) => l || '/'),
      ...translatedPages.flatMap((p) => languages.map((l) => l + p)),
      '/privacy',
      '/terms',
    ]
      .map((p) => 'https://crystal.design' + p)
      .sort(),
  );
});
await check('robots', async () => {
  const r = await fetch(base + '/robots.txt');
  assert.equal(r.status, 200);
  assert(
    (await r.text()).includes('Sitemap: https://crystal.design/sitemap.xml'),
  );
});
for (const path of [
  '/invite',
  '/download',
  '/scenes/agent-turn.html',
  '/scenes/hero-editor.html',
])
  await check(path, async () => {
    const r = await fetch(base + path);
    assert.equal(r.status, 200);
    const d = new JSDOM(await r.text(), {
      virtualConsole: new VirtualConsole(),
    }).window.document;
    assert(d.querySelector('meta[name=robots]')?.content.includes('noindex'));
  });
await check('llms.txt', async () => {
  const r = await fetch(base + '/llms.txt');
  assert.equal(r.status, 200);
  assert(r.headers.get('content-type').startsWith('text/markdown'));
  const text = await r.text();
  assert(
    text.startsWith('# Crystal\n\n> '),
    'llms.txt must open with name and summary',
  );
  assert(text.includes('## FAQ'));
});
await check('docs/llms.txt', async () => {
  const r = await fetch(base + '/docs/llms.txt', { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert(r.headers.get('content-type').startsWith('text/markdown'));
  assert.equal(
    await r.text(),
    await (await fetch(base + '/llms.txt')).text(),
    'docs/llms.txt must be llms.txt',
  );
});
await check('Markdown of every page', async () => {
  const sitemap = await (await fetch(base + '/sitemap.xml')).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]*)/g)]
    .map(([, loc]) => new URL(loc).pathname)
    // The legal pages are in HTML only.
    .filter((path) => !['/privacy', '/terms'].includes(path));
  for (const path of paths) {
    const address = (path === '/' ? '/index' : path) + '.md';
    const r = await fetch(base + address);
    assert.equal(r.status, 200, address);
    assert(r.headers.get('content-type').startsWith('text/markdown'), address);
    const asked = await fetch(base + path, {
      headers: { accept: 'text/markdown, text/html, */*' },
    });
    assert.equal(await asked.text(), await r.text(), `${path} asked for`);
  }
  const page = await fetch(base + '/docs');
  assert(page.headers.get('content-type').startsWith('text/html'));
  assert.match(page.headers.get('vary') ?? '', /\bAccept\b/);
  assert(
    (await page.text()).includes('href="https://crystal.design/docs.md"'),
    'The page names its Markdown',
  );
  assert.equal((await fetch(base + '/no-such-page.md')).status, 404);
});
await check('languages', async () => {
  const r = await fetch(base + '/ja/pricing');
  assert.equal(r.status, 200);
  const doc = new JSDOM(await r.text()).window.document;
  assert.equal(doc.documentElement.lang, 'ja');
  const canonical = doc.head.querySelector('link[rel=canonical]')?.href;
  assert(canonical?.endsWith('/ja/pricing'), `canonical ${canonical}`);
  const languages = [
    ...doc.head.querySelectorAll('link[rel=alternate][hreflang]'),
  ].map((x) => x.getAttribute('hreflang'));
  for (const tag of ['en', 'zh-Hans', 'hi', 'ja', 'es', 'pt-BR', 'x-default'])
    assert(languages.includes(tag), `Missing hreflang ${tag}`);
  // A Japanese browser is sent to Japanese, unless its reader chose otherwise.
  const matched = await fetch(base + '/pricing', {
    headers: { 'accept-language': 'ja' },
    redirect: 'manual',
  });
  assert.equal(matched.status, 307);
  assert(matched.headers.get('location').endsWith('/ja/pricing'));
  assert.match(matched.headers.get('cache-control') ?? '', /no-store/);
  const chosen = await fetch(base + '/pricing', {
    headers: { 'accept-language': 'ja', cookie: 'crystal-locale=en' },
    redirect: 'manual',
  });
  assert.equal(chosen.status, 200);
  const english = await fetch(base + '/en/pricing', { redirect: 'manual' });
  assert.equal(english.status, 308);
  // The legal pages are in English only.
  const legal = await fetch(base + '/ja/terms', { redirect: 'manual' });
  assert.equal(legal.status, 308);
});
await check('true 404', async () =>
  assert.equal((await fetch(base + '/does-not-exist-seo-audit')).status, 404),
);
process.exitCode = failures ? 1 : 0;
