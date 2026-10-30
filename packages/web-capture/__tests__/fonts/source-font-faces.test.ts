import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { collectSourceFontFaces } from '../../src/fonts/source-font-faces';
import { closeBrowser, newPage } from '../_chromium';
import { playwrightTestHost } from '../_playwrightHost';
import { closeWebKit, newWebKitPage } from '../_webkit';

const font = readFileSync(
  new URL('../fixtures/fonts/Inter-Regular.woff2', import.meta.url),
);
let origin = '';
let cdn = '';
const readableCss = '@font-face{font-family:LiveFont;src:url(/old.woff2)}';
const protectedCss =
  '@font-face{font-family:ProtectedFont;src:url(/protected.woff2)}';
const mixedCss = '@font-face{font-family:SharedFont;src:url(/old.woff2)}';
const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://example.test').pathname;
  if (path.endsWith('.woff2')) {
    response.writeHead(200, {
      'content-type': 'font/woff2',
      'access-control-allow-origin': '*',
    });
    response.end(font);
  } else if (['/live.css', '/protected.css', '/mixed.css'].includes(path)) {
    response.writeHead(200, {
      'content-type': 'text/css',
      'access-control-allow-origin': '*',
    });
    response.end(
      path === '/live.css'
        ? readableCss
        : path === '/mixed.css'
          ? mixedCss
          : protectedCss,
    );
  } else {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      `<link rel="stylesheet" href="/live.css?v=1"><link rel="stylesheet" href="${cdn}/protected.css"><div style="font:16px LiveFont">live</div><div style="font:16px ProtectedFont">protected</div>`,
    );
  }
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture listener');
  origin = `http://127.0.0.1:${address.port}`;
  cdn = `http://localhost:${address.port}`;
});
afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

for (const engine of ['Chromium', 'WebKit'] as const)
  it(`${engine} uses current readable CSSOM and parses response bodies only for protected sheets`, async () => {
    const page = await (engine === 'Chromium' ? newPage() : newWebKitPage());
    try {
      await page.goto(origin);
      await page.evaluate(async () => {
        await document.fonts.ready;
        const sheet = document.styleSheets[0]!;
        sheet.deleteRule(0);
        sheet.insertRule(
          '@font-face{font-family:LiveFont;src:url(/current.woff2)}',
        );
        await document.fonts.load('16px LiveFont');
      });
      expect(
        await page.evaluate(() => {
          try {
            void document.styleSheets[1]!.cssRules;
            return false;
          } catch {
            return true;
          }
        }),
      ).toBe(true);
      const faces = await collectSourceFontFaces(
        playwrightTestHost(page),
        [
          { url: `${origin}/live.css?v=1#transport`, text: readableCss },
          { url: `${cdn}/protected.css`, text: protectedCss },
        ],
        ['LiveFont', 'ProtectedFont'],
        256,
      );
      expect(faces).toEqual([
        {
          family: 'LiveFont',
          weight: 'auto',
          italic: false,
          urls: [`${origin}/current.woff2`],
        },
        {
          family: 'ProtectedFont',
          weight: 'auto',
          italic: false,
          urls: [`${cdn}/protected.woff2`],
        },
      ]);
    } finally {
      await page.close();
    }
  });

for (const engine of ['Chromium', 'WebKit'] as const)
  for (const readableFirst of [true, false])
    for (const protectedLast of [false, true])
      it(`${engine} preserves mixed readable/protected occurrences of one URL, readable first=${readableFirst}, protected last=${protectedLast}`, async () => {
        const page = await (engine === 'Chromium'
          ? newPage()
          : newWebKitPage());
        try {
          await page.goto(origin);
          const link = (readable: boolean) =>
            `<link rel="stylesheet" ${readable ? 'crossorigin="anonymous"' : ''} href="${cdn}/mixed.css">`;
          await page.setContent(
            `${link(readableFirst)}${link(!readableFirst)}${protectedLast ? link(false) : ''}<div style="font:16px SharedFont">Shared text</div>`,
          );
          await page.evaluate(async (readableFirst) => {
            await document.fonts.ready;
            const sheet = document.styleSheets[readableFirst ? 0 : 1]!;
            sheet.deleteRule(0);
            sheet.insertRule(
              '@font-face{font-family:SharedFont;src:url(/current.woff2)}',
            );
            await document.fonts.load('16px SharedFont');
          }, readableFirst);
          const faces = await collectSourceFontFaces(
            playwrightTestHost(page),
            [{ url: `${cdn}/mixed.css`, text: mixedCss }],
            ['SharedFont'],
            256,
          );
          const current = {
            family: 'SharedFont',
            weight: 'auto',
            italic: false,
            urls: [`${cdn}/current.woff2`],
          };
          const old = {
            family: 'SharedFont',
            weight: 'auto',
            italic: false,
            urls: [`${cdn}/old.woff2`],
          };
          expect(faces).toEqual(
            readableFirst || protectedLast ? [current, old] : [old, current],
          );
        } finally {
          await page.close();
        }
      });
