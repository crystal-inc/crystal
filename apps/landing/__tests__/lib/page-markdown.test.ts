import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getCopy } from '../../src/content/i18n';
import { isSitePage, SITE_PAGES } from '../../src/content/site-pages';
import { LOCALES, splitLocale } from '../../src/i18n/locales';
import { readMarkdownAddress } from '../../src/lib/markdown/markdown-request';
import { pageMarkdown } from '../../src/lib/markdown/page-markdown';
import { markdownUrl, SITE_URL } from '../../src/lib/seo';

const PUBLIC_DIR = join(__dirname, '../../public');

/** A page without what it quotes as code, where anything may stand. */
const prose = (markdown: string) =>
  markdown.replace(/^(`{3,})[\s\S]*?^\1$/gm, '').replace(/`[^`\n]*`/g, '');

describe('the Markdown of a page', () => {
  it.each(LOCALES)('exists for every page, whole, in %s', async (locale) => {
    for (const { path } of SITE_PAGES) {
      const markdown = await pageMarkdown(path, locale);
      const name = `${locale} ${path}`;
      expect(markdown, name).toBeDefined();
      const text = prose(markdown ?? '');
      expect(text.match(/^# .+$/gm), name).toHaveLength(1);
      // Nothing of the page's own components is left, nor a hole for one.
      expect(text, name).not.toMatch(/<\/?[A-Z]|undefined|\[object|\[\]\(/);
      // Every link is a full address; one of ours leads to a page there is.
      for (const [, href = ''] of text.matchAll(/\]\(([^)]*)\)/g)) {
        expect(href, name).toMatch(/^(https:\/\/|mailto:|#)/);
        if (href.startsWith('#')) continue;
        const { origin, pathname } = new URL(href);
        if (origin !== SITE_URL) continue;
        const page = readMarkdownAddress(pathname);
        if (page) {
          expect(isSitePage(page.path), `${name}: ${href}`).toBe(true);
          expect(page.locale, `${name}: ${href}`).toBe(locale);
        } else {
          expect(
            splitLocale(pathname).path === '/download' ||
              existsSync(join(PUBLIC_DIR, pathname)),
            `${name}: ${href}`,
          ).toBe(true);
        }
      }
    }
  });

  it('opens with the way to every other page', async () => {
    const markdown = await pageMarkdown('/docs/editor/components', 'en');
    expect(markdown?.split('\n')[0]).toBe(
      '> Source: https://crystal.design/docs/editor/components. Every page of Crystal as Markdown: https://crystal.design/llms.txt',
    );
  });

  it('is written from the words the page shows, in its language', async () => {
    const copy = getCopy('ja');
    const { title, description } = copy.docPages.editor.pages.components;
    const markdown = await pageMarkdown('/docs/editor/components', 'ja');
    expect(markdown).toContain(`# ${title}\n\n> ${description}`);
    const home = await pageMarkdown('/', 'ja');
    for (const item of copy.faq.items)
      expect(home).toContain(`### ${item.question}\n\n${item.answer}`);
  });

  it('is at an address that reads back as the page', () => {
    for (const locale of LOCALES)
      for (const { path } of SITE_PAGES)
        expect(
          readMarkdownAddress(new URL(markdownUrl(path, locale)).pathname),
        ).toEqual({ locale, path });
  });

  it('is nothing for an address with no page', async () => {
    expect(await pageMarkdown('/docs/editor/nope', 'en')).toBeUndefined();
  });
});
