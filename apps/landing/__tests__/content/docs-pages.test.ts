import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DOC_SECTIONS,
  docNeighbours,
  findDocPage,
  listDocPages,
  START_HERE,
  type DocSection,
} from '../../src/content/docs/pages';
import { LOCALES } from '../../src/i18n/locales';

const BODIES_DIR = join(__dirname, '../../src/content/docs');
const body = (locale: string, section: string, slug: string) =>
  join(BODIES_DIR, locale, section, `${slug}.mdx`);

describe('docs pages', () => {
  it('has every registered page in every language', () => {
    for (const locale of LOCALES)
      for (const { section, page } of listDocPages())
        expect(
          existsSync(body(locale, section.id, page.slug)),
          `${locale}/${section.id}/${page.slug}`,
        ).toBe(true);
  });

  it('documents the 1× fallback for fixed-size Figma exports in every language', () => {
    for (const locale of LOCALES) {
      const guide = readFileSync(body(locale, 'files', 'import'), 'utf8');
      expect(guide, locale).toMatch(/^\|.*\|.*1×.*\|$/m);
    }
  });

  it('keeps every href unique', () => {
    const hrefs = listDocPages().map((entry) => entry.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(new Set(DOC_SECTIONS.map((section) => section.id)).size).toBe(
      DOC_SECTIONS.length,
    );
  });

  it('pages through the sidebar order, across sections', () => {
    const sections: DocSection[] = [
      {
        id: 'a',
        title: 'A',
        description: '',
        pages: [{ slug: 'one', title: 'One', description: '' }],
      },
      {
        id: 'b',
        title: 'B',
        description: '',
        pages: [
          { slug: 'two', title: 'Two', description: '' },
          { slug: 'three', title: 'Three', description: '' },
        ],
      },
    ];

    const first = docNeighbours('/docs/a/one', sections);
    expect(first.previous).toBeUndefined();
    expect(first.next?.href).toBe('/docs/b/two');

    const middle = docNeighbours('/docs/b/two', sections);
    expect(middle.previous?.href).toBe('/docs/a/one');
    expect(middle.next?.href).toBe('/docs/b/three');

    expect(docNeighbours('/docs/b/three', sections).next).toBeUndefined();
    expect(docNeighbours('/docs', sections)).toEqual({});
    expect(findDocPage('b', 'three', sections)?.page.title).toBe('Three');
    expect(findDocPage('a', 'three', sections)).toBeUndefined();
  });
});

describe('docs figures', () => {
  const FIGURES_DIR = join(__dirname, '../../public/docs/figures');
  const manifest: Record<string, { width: number; height: number }> =
    JSON.parse(
      readFileSync(
        join(__dirname, '../../src/content/docs/figures.json'),
        'utf8',
      ),
    );

  it('has a capture and a size for every figure a page shows', () => {
    for (const locale of LOCALES)
      for (const { section, page } of listDocPages()) {
        const path = body(locale, section.id, page.slug);
        if (!existsSync(path)) continue;
        const mdx = readFileSync(path, 'utf8');
        for (const [, id] of mdx.matchAll(
          /<Figure[^>]*\bid=['"]([^'"]+)['"]/g,
        )) {
          expect(
            manifest[id],
            `${locale}/${section.id}/${page.slug}: ${id}`,
          ).toBeDefined();
          expect(existsSync(join(FIGURES_DIR, `${id}.webp`)), id).toBe(true);
        }
      }
  });

  it('starts the home from registered pages and captured figures', () => {
    for (const { page, figure } of START_HERE) {
      const [section, slug] = page.split('/');
      expect(findDocPage(section, slug), page).toBeDefined();
      expect(manifest[figure], figure).toBeDefined();
    }
  });
});
