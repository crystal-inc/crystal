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
for (const path of ['/', '/waitlist', '/download', '/privacy', '/terms'])
  await check(path, async () => {
    const r = await fetch(base + path);
    assert.equal(r.status, 200);
    const doc = new JSDOM(await r.text(), {
      virtualConsole: new VirtualConsole(),
    }).window.document;
    assert.equal(doc.querySelectorAll('link[rel=canonical]').length, 1);
    assert.equal(
      doc.querySelector('link[rel=canonical]').href,
      'https://crystal.design' + (path === '/' ? '/' : path),
    );
    assert.equal(
      new URL(doc.querySelector('meta[property="og:url"]').content).href,
      'https://crystal.design' + path,
    );
    assert.equal(
      doc.querySelector('meta[property="og:title"]').content,
      doc.title,
    );
    assert.equal(
      doc.querySelector('meta[name="twitter:title"]').content,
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
      for (const phrase of [
        'Less repetition. More imagination.',
        'Everything you need to design.',
        'Your next idea starts here.',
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
  assert.deepEqual(
    [...d.querySelectorAll('loc')].map((x) => x.textContent).sort(),
    ['/', '/waitlist', '/download', '/privacy', '/terms']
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
for (const path of ['/editor-embed.html', '/editor-agent-embed.html'])
  await check(path, async () => {
    const r = await fetch(base + path);
    assert.equal(r.status, 200);
    const d = new JSDOM(await r.text(), {
      virtualConsole: new VirtualConsole(),
    }).window.document;
    assert(d.querySelector('meta[name=robots]')?.content.includes('noindex'));
  });
await check('true 404', async () =>
  assert.equal((await fetch(base + '/does-not-exist-seo-audit')).status, 404),
);
process.exitCode = failures ? 1 : 0;
