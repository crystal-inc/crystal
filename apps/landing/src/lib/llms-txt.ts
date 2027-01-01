import { landingCopy } from '../content/landing-copy';
import { DEFAULT_LOCALE } from '../i18n/locales';
import {
  blocks,
  capabilities,
  docsIndex,
  oneLine,
  questions,
} from './markdown/copy-pages';
import { linkMarkdown } from './markdown/page-markdown';

/**
 * /llms.txt (llmstxt.org): the site in plain Markdown for language models,
 * built from the copy the landing shows: what Crystal is, what it costs, what
 * it does, the FAQ, then every page there is, each linked as Markdown. The
 * docs are listed from their registry, so a new page lists itself.
 */
export function llmsText(): string {
  const copy = landingCopy;
  const text = blocks(
    `# ${copy.brandName}`,
    `> ${copy.metadataDescription}`,
    'The links below that end in `.md` are Markdown. The same pages without `.md` are HTML, or Markdown when asked for with the header `Accept: text/markdown`.',
    [
      `${copy.agentSection.title} ${copy.agentSection.lead}`,
      `${copy.effects.title} ${copy.effects.lead}`,
    ].join('\n'),
    '## What it costs',
    `${oneLine(copy.pricing.title)} ${copy.pricing.lead}`,
    '## What it does',
    capabilities(copy),
    '## FAQ',
    questions(copy),
    docsIndex(copy),
    '## Links',
    [
      '- [Download for Mac](/download)',
      '- [Home](/)',
      '- [Pricing](/pricing)',
      '- [Docs](/docs)',
      '- [Blog](/blog)',
      '- [Contact](/contact)',
      `- [Source on GitHub](${copy.sourceHref})`,
      `- [Crystal on X](${copy.xHref})`,
    ].join('\n'),
  );
  return `${linkMarkdown(text, DEFAULT_LOCALE, copy)}\n`;
}
