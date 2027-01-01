import {
  listBlogPosts,
  blogPosts,
  PUBLISHED_ONLY,
} from '../../content/blog/posts';
import { docHref, docSections } from '../../content/docs/pages';
import type { Copy } from '../../content/i18n/copy-type';
import type { CopyPage } from '../../content/site-pages';

/**
 * The pages whose words are in the copy, written as Markdown from that same
 * copy, in its language. Links are the site's own paths: page-markdown.ts
 * makes them addresses. A page added to `COPY_PAGES` does not compile until
 * it is written here.
 */
export const COPY_PAGE_MARKDOWN: Readonly<
  Record<CopyPage, (copy: Copy) => string>
> = {
  '/': (copy) =>
    blocks(
      `# ${copy.metadataTitle}`,
      `> ${copy.metadataDescription}`,
      oneLine(copy.framer.hero.description),
      `## ${copy.agentSection.title}`,
      copy.agentSection.lead,
      `## ${copy.directions.title}`,
      copy.directions.lead,
      `## ${copy.toolkit.title}`,
      copy.toolkit.lead,
      capabilities(copy),
      `## ${copy.effects.title}`,
      copy.effects.lead,
      copy.effects.items
        .map((item) => `- **${item.name}**: ${item.description}`)
        .join('\n'),
      `## ${copy.faq.title}`,
      questions(copy),
      `## ${copy.downloadSection.title}`,
      copy.downloadSection.lead,
      [
        `- [${copy.framer.hero.primaryAction}](/download)`,
        `- [${copy.docs.title}](/docs)`,
        `- [GitHub](${copy.sourceHref})`,
      ].join('\n'),
    ),
  '/pricing': ({ pricing, sourceHref }) =>
    blocks(
      `# ${pricing.metadataTitle}`,
      `> ${pricing.metadataDescription}`,
      oneLine(pricing.title),
      pricing.lead,
      [
        `- [${pricing.sourceAction}](${sourceHref})`,
        `- [${pricing.downloadAction}](/download)`,
      ].join('\n'),
    ),
  '/contact': ({ contact, xHandle, xHref }) =>
    blocks(
      `# ${contact.metadataTitle}`,
      `> ${contact.metadataDescription}`,
      [
        `- ${contact.headingLead} [${contact.message.to}](mailto:${contact.message.to})`,
        `- ${contact.xLabel}: [${xHandle}](${xHref})`,
        `- ${contact.support.label} [${contact.support.address}](mailto:${contact.support.address})`,
        `- ${contact.bug.label} [${contact.bug.action}](${contact.bug.href})`,
      ].join('\n'),
    ),
  '/blog': (copy) => {
    const posts = listBlogPosts(blogPosts(copy), PUBLISHED_ONLY);
    return blocks(
      `# ${copy.blog.metadataTitle}`,
      `> ${copy.blog.metadataDescription}`,
      posts.length === 0
        ? copy.blog.empty
        : posts
            .map(
              (post) =>
                `- [${post.title}](/blog/${post.slug}) (${post.publishedAt}): ${post.description}`,
            )
            .join('\n'),
    );
  },
  '/docs': (copy) =>
    blocks(
      `# ${copy.docs.metadataTitle}`,
      `> ${copy.docs.metadataDescription}`,
      docsIndex(copy),
    ),
};

/** What Crystal does, a line each. */
export function capabilities(copy: Copy): string {
  return copy.toolkit.rows
    .map((row) => `- ${row.capability}. ${row.detail}`)
    .join('\n');
}

export function questions(copy: Copy): string {
  return blocks(
    ...copy.faq.items.flatMap((item) => [`### ${item.question}`, item.answer]),
  );
}

/** Every docs page under its section, with what it covers. */
export function docsIndex(copy: Copy): string {
  return blocks(
    ...docSections(copy).flatMap((section) => [
      `## ${section.title}`,
      section.description,
      section.pages
        .map(
          (page) =>
            `- [${page.title}](${docHref(section, page)}): ${page.description}`,
        )
        .join('\n'),
    ]),
  );
}

export function blocks(...parts: readonly string[]): string {
  return parts.join('\n\n');
}

/** A title broken over lines for the page, as one sentence. */
export function oneLine(text: string): string {
  return text.replaceAll('\n', ' ');
}
