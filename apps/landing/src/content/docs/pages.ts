import type { Copy } from '../i18n/copy-type';
import { landingCopy } from '../landing-copy';

/**
 * Every page of the docs, by section. A page's body is its MDX at
 * `src/content/docs/<locale>/<section>/<slug>.mdx`; this list holds what the
 * docs home, the sidebar, the pager, the sitemap and the header's Product
 * menu need without loading any body.
 *
 * The Product menu is this list: each section is one of its groups and each
 * page one of its links, under `menuLabel` when the page's title reads too
 * long or too plain for a menu.
 */
type DocPage = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** The page's name in the header's Product menu, if not its title. */
  readonly menuLabel?: string;
};

export type DocSection = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly pages: readonly DocPage[];
};

/**
 * The docs' order: each section by id, and its pages by slug. Their words
 * are each language's (`docPages` in the copy).
 */
const DOC_ORDER: readonly { id: string; pages: readonly string[] }[] = [
  {
    id: 'editor',
    pages: [
      'frames-and-auto-layout',
      'vectors',
      'components',
      'programs',
      'design-tokens',
    ],
  },
  {
    id: 'agents',
    pages: ['built-in-agent', 'connect-your-agent', 'crystal-format'],
  },
  {
    id: 'files',
    pages: ['files-and-pages', 'import', 'export', 'mac-app'],
  },
];

type DocText = {
  readonly title: string;
  readonly description: string;
  readonly menuLabel?: string;
};

/** The docs' sections in reading order, in one language's words. */
export function docSections(copy: Copy): DocSection[] {
  const text = copy.docPages as Readonly<
    Record<string, DocText & { pages: Readonly<Record<string, DocText>> }>
  >;
  return DOC_ORDER.map((section) => {
    const sectionText = text[section.id];
    if (!sectionText)
      throw new Error(`No words for docs section "${section.id}".`);
    return {
      id: section.id,
      title: sectionText.title,
      description: sectionText.description,
      pages: section.pages.map((slug) => {
        const page = sectionText.pages[slug];
        if (!page)
          throw new Error(`No words for docs page "${section.id}/${slug}".`);
        return { slug, ...page };
      }),
    };
  });
}

/** The sections in English: what the sitemap and tests read. */
export const DOC_SECTIONS: readonly DocSection[] = docSections(landingCopy);

export function docHref(section: DocSection, page: DocPage): string {
  return `/docs/${section.id}/${page.slug}`;
}

export type DocEntry = {
  readonly section: DocSection;
  readonly page: DocPage;
  readonly href: string;
};

/** Every page in reading order: the sidebar's order, the pager's. */
export function listDocPages(
  sections: readonly DocSection[] = DOC_SECTIONS,
): DocEntry[] {
  return sections.flatMap((section) =>
    section.pages.map((page) => ({
      section,
      page,
      href: docHref(section, page),
    })),
  );
}

export function findDocPage(
  sectionId: string,
  slug: string,
  sections: readonly DocSection[] = DOC_SECTIONS,
): DocEntry | undefined {
  return listDocPages(sections).find(
    (entry) => entry.section.id === sectionId && entry.page.slug === slug,
  );
}

/** The pages before and after the one at `href`, in reading order. */
export function docNeighbours(
  href: string,
  sections: readonly DocSection[] = DOC_SECTIONS,
): { previous?: DocEntry; next?: DocEntry } {
  const pages = listDocPages(sections);
  const index = pages.findIndex((entry) => entry.href === href);
  if (index < 0) return {};
  return { previous: pages[index - 1], next: pages[index + 1] };
}

/**
 * The docs home's first row: a page each to start from, shown by one of its
 * editor captures (an id in figures.json).
 */
export const START_HERE: readonly { page: string; figure: string }[] = [
  { page: 'editor/frames-and-auto-layout', figure: 'auto-layout-spacing' },
  { page: 'editor/design-tokens', figure: 'tokens-panel' },
  { page: 'editor/programs', figure: 'program-canvas' },
];
