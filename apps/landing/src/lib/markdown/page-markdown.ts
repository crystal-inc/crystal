import { docMarkdown, postMarkdown } from '../../content/bodies';
import { blogPosts } from '../../content/blog/posts';
import { docSections, findDocPage } from '../../content/docs/pages';
import { getCopy } from '../../content/i18n';
import type { Copy } from '../../content/i18n/copy-type';
import {
  COPY_PAGES,
  isSitePage,
  type CopyPage,
} from '../../content/site-pages';
import type { Locale } from '../../i18n/locales';
import { markdownUrl, SITE_URL, siteUrl } from '../seo';
import { blocks, COPY_PAGE_MARKDOWN } from './copy-pages';

const LLMS_TXT = `${SITE_URL}/llms.txt`;

/**
 * A page of the site as Markdown, in one language: the words the page shows,
 * from where the page reads them, so there is nothing to keep in step. It
 * opens with the way to every other page, since an agent that lands on one
 * page otherwise guesses at the addresses of the rest.
 */
export async function pageMarkdown(
  path: string,
  locale: Locale,
): Promise<string | undefined> {
  if (!isSitePage(path)) return undefined;
  const copy = getCopy(locale);
  const page = isCopyPage(path)
    ? COPY_PAGE_MARKDOWN[path](copy)
    : await bodyPage(path, locale, copy);
  return `${blocks(
    `> Source: ${siteUrl(path, locale)}. Every page of Crystal as Markdown: ${LLMS_TXT}`,
    linkMarkdown(page, locale, copy),
  )}\n`;
}

/** What an address with no page answers: the way to the ones there are. */
export function missingMarkdown(): string {
  return `${blocks(
    '# Page not found',
    `Every page of Crystal as Markdown: ${LLMS_TXT}`,
  )}\n`;
}

/**
 * The site's own links in a page, as full addresses in its language: to a
 * page's Markdown where it has one, so an agent stays in Markdown from link
 * to link. A link with no words (`Related` in an MDX body) gets the title
 * and the line of the page it leads to.
 */
export function linkMarkdown(
  markdown: string,
  locale: Locale,
  copy: Copy,
): string {
  return markdown
    .replace(/\[\]\((\/docs\/[^)\s]+)\)/g, (_, path: string) => {
      const { page } = docEntry(path, copy);
      return `[${page.title}](${path}): ${page.description}`;
    })
    .replace(/\]\((\/[^)\s]*)\)/g, (_, href: string) => {
      const [path = '/', anchor] = href.split('#');
      return `](${siteAddress(path, locale)}${anchor ? `#${anchor}` : ''})`;
    });
}

function siteAddress(path: string, locale: Locale): string {
  if (isSitePage(path)) return markdownUrl(path, locale);
  // A file (a docs figure) is one for every language.
  return /\.\w+$/.test(path) ? `${SITE_URL}${path}` : siteUrl(path, locale);
}

function isCopyPage(path: string): path is CopyPage {
  return (COPY_PAGES as readonly string[]).includes(path);
}

/** A docs page or a post: its title and line from the copy, then its body. */
async function bodyPage(
  path: string,
  locale: Locale,
  copy: Copy,
): Promise<string> {
  const [, area, ...rest] = path.split('/');
  if (area === 'docs') {
    const { section, page } = docEntry(path, copy);
    return blocks(
      `# ${page.title}`,
      `> ${page.description}`,
      await docMarkdown(locale, section.id, page.slug),
    );
  }
  const slug = rest.join('/');
  const post = blogPosts(copy).find((entry) => entry.slug === slug);
  if (area !== 'blog' || !post) throw new Error(`No Markdown for "${path}".`);
  return blocks(
    `# ${post.title}`,
    `> ${post.description}`,
    `${post.author}, ${post.publishedAt}`,
    await postMarkdown(locale, slug),
  );
}

function docEntry(path: string, copy: Copy) {
  const [, , section = '', slug = ''] = path.split('/');
  const entry = findDocPage(section, slug, docSections(copy));
  if (!entry) throw new Error(`No docs page at "${path}".`);
  return entry;
}
