import { landingCopy } from '../content/landing-copy';
import { SITE_URL } from './seo';

/**
 * /llms.txt (llmstxt.org): the site in plain Markdown for language models,
 * built from the copy the landing shows: what Crystal is, what it costs, what it
 * does, the FAQ, and where to read more.
 */
export function llmsText(): string {
  const copy = landingCopy;

  return [
    `# ${copy.brandName}`,
    '',
    `> ${copy.metadataDescription}`,
    '',
    `${copy.agentSection.title} ${copy.agentSection.lead}`,
    `${copy.effects.title} ${copy.effects.lead}`,
    '',
    '## What it costs',
    '',
    `${copy.pricing.title.replace('\n', ' ')} ${copy.pricing.lead}`,
    '',
    '## What it does',
    '',
    ...copy.toolkit.rows.map((row) => `- ${row.capability}. ${row.detail}`),
    '',
    '## FAQ',
    '',
    ...copy.faq.items.flatMap((item) => [
      `### ${item.question}`,
      '',
      item.answer,
      '',
    ]),
    '## Links',
    '',
    `- [Download for Mac](${SITE_URL}/download)`,
    `- [Pricing](${SITE_URL}/pricing)`,
    `- [Contact](${SITE_URL}/contact)`,
    `- [Docs](${SITE_URL}/docs)`,
    `- [Blog](${SITE_URL}/blog)`,
    `- [Source on GitHub](${copy.sourceHref})`,
    `- [Crystal on X](${copy.xHref})`,
    '',
  ].join('\n');
}
