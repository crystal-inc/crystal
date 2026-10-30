import { afterAll, expect, it } from 'vitest';
import { extractCssImportUrls } from '../src';
import { CSS_IMPORT_CASES } from './_cssImportCases';
import { closeBrowser, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});
const base = 'https://styles.example.test/css/main.css';
for (const [engine, open] of [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const)
  it(`${engine} agrees with native CSSImportRule URLs for valid syntax and ignores string/comment/nested decoys`, async () => {
    const page = await open(
      '<base href="https://styles.example.test/css/main.css">',
    );
    await page.route('**/*', (route) => route.abort());
    try {
      const native = await page.evaluate(
        (cases) =>
          cases.map(({ css }) => {
            const style = document.createElement('style');
            style.media = 'not all';
            style.textContent = css;
            document.head.append(style);
            try {
              return [...style.sheet!.cssRules]
                .filter(
                  (rule): rule is CSSImportRule =>
                    rule instanceof CSSImportRule,
                )
                .map((rule) => new URL(rule.href, document.baseURI).href);
            } finally {
              style.remove();
            }
          }),
        CSS_IMPORT_CASES,
      );
      expect(
        CSS_IMPORT_CASES.map((fixture) => ({
          name: fixture.name,
          urls: extractCssImportUrls(fixture.css).map(
            (href) => new URL(href, base).href,
          ),
        })),
      ).toEqual(
        CSS_IMPORT_CASES.map((fixture, index) => ({
          name: fixture.name,
          urls: native[index],
        })),
      );
    } finally {
      await page.close();
    }
  });
