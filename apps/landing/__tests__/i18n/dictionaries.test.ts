import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOG_POSTS } from '../../src/content/blog/posts';
import { getCopy } from '../../src/content/i18n';
import { landingCopy } from '../../src/content/landing-copy';
import { LOCALES } from '../../src/i18n/locales';
import { slugify } from '../../src/lib/mdx/rehype-heading-anchors.mjs';

/** Values that are the same in every language: where links go, ids, names. */
const KEPT = new Set([
  'href',
  'id',
  'sourceHref',
  'xHref',
  'xHandle',
  'to',
  'address',
  'external',
  'brandName',
]);

/** Every difference in shape between a language and English, by path. */
function shapeDifferences(
  english: unknown,
  other: unknown,
  path = '',
): string[] {
  if (typeof english === 'string')
    return typeof other === 'string' && other.trim()
      ? []
      : [`${path}: not a translated string`];
  if (Array.isArray(english)) {
    if (!Array.isArray(other) || other.length !== english.length)
      return [`${path}: ${english.length} items in English`];
    return english.flatMap((item, index) =>
      shapeDifferences(item, other[index], `${path}[${index}]`),
    );
  }
  if (english && typeof english === 'object') {
    if (!other || typeof other !== 'object') return [`${path}: not an object`];
    const keys = Object.keys(english);
    const otherKeys = Object.keys(other);
    const missing = keys.filter((key) => !otherKeys.includes(key));
    const extra = otherKeys.filter((key) => !keys.includes(key));
    return [
      ...missing.map((key) => `${path}.${key}: missing`),
      ...extra.map((key) => `${path}.${key}: not in English`),
      ...keys
        .filter((key) => otherKeys.includes(key))
        .flatMap((key) => {
          const value = (english as Record<string, unknown>)[key];
          const translated = (other as Record<string, unknown>)[key];
          if (KEPT.has(key) || typeof value !== 'string')
            return typeof value === 'object' && value !== null
              ? shapeDifferences(value, translated, `${path}.${key}`)
              : value === translated
                ? []
                : [`${path}.${key}: must stay ${JSON.stringify(value)}`];
          return shapeDifferences(value, translated, `${path}.${key}`);
        }),
    ];
  }
  return english === other ? [] : [`${path}: must stay ${String(english)}`];
}

/** The placeholders a string fills in (`{chip}`). */
const placeholders = (text: string) =>
  [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort();

describe('dictionaries', () => {
  it.each(LOCALES)(
    '%s has every word English has, and keeps its links',
    (locale) => {
      expect(shapeDifferences(landingCopy, getCopy(locale))).toEqual([]);
    },
  );

  it.each(LOCALES)('%s fills the same placeholders', (locale) => {
    const copy = getCopy(locale);
    expect(placeholders(copy.macDownload.downloadFor)).toEqual(
      placeholders(landingCopy.macDownload.downloadFor),
    );
    expect(placeholders(copy.docs.copyPage.prompt)).toEqual(
      placeholders(landingCopy.docs.copyPage.prompt),
    );
    for (const key of ['title', 'joinedLead'] as const)
      expect(placeholders(copy.waitlist[key])).toEqual(
        placeholders(landingCopy.waitlist[key]),
      );
  });

  it.each(LOCALES)('%s has every blog post body', (locale) => {
    for (const post of BLOG_POSTS)
      expect(
        statSync(
          join(__dirname, '../../src/content/blog', locale, `${post.slug}.mdx`),
        ).isFile(),
      ).toBe(true);
  });

  it('keeps every body’s components and links in every language', () => {
    const root = join(__dirname, '../../src/content/docs/en');
    for (const section of readdirSync(root))
      for (const file of readdirSync(join(root, section))) {
        const english = readFileSync(join(root, section, file), 'utf8');
        const tags = (mdx: string) =>
          [...mdx.matchAll(/<(Figure|Related|Kbd|Steps|Callout)\b/g)].length;
        const links = (mdx: string) =>
          [...mdx.matchAll(/\]\((\/[^)\s]*)\)/g)].map((m) => m[1]).sort();
        for (const locale of LOCALES) {
          const other = readFileSync(
            join(__dirname, '../../src/content/docs', locale, section, file),
            'utf8',
          );
          expect(tags(other), `${locale}/${section}/${file}`).toBe(
            tags(english),
          );
          expect(links(other), `${locale}/${section}/${file}`).toEqual(
            links(english),
          );
        }
      }
  });

  it('links every in-page anchor of a body to one of its own headings', () => {
    const root = join(__dirname, '../../src/content/docs');
    for (const locale of LOCALES)
      for (const section of readdirSync(join(root, locale)))
        for (const file of readdirSync(join(root, locale, section))) {
          const mdx = readFileSync(join(root, locale, section, file), 'utf8');
          const ids = [...mdx.matchAll(/^#{2,3} (.+)$/gm)].map((match) =>
            slugify(match[1] ?? ''),
          );
          for (const [, anchor] of mdx.matchAll(/\]\(#([^)]+)\)/g))
            expect(ids, `${locale}/${section}/${file}: #${anchor}`).toContain(
              anchor,
            );
        }
  });
});
