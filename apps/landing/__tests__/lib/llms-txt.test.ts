import { describe, expect, it } from 'vitest';
import { listDocPages } from '../../src/content/docs/pages';
import { landingCopy } from '../../src/content/landing-copy';
import { llmsText } from '../../src/lib/llms-txt';

describe('llms.txt', () => {
  const text = llmsText();

  it('opens with the name and the summary, as llmstxt.org asks', () => {
    expect(text.split('\n').slice(0, 3)).toEqual([
      '# Crystal',
      '',
      `> ${landingCopy.metadataDescription}`,
    ]);
  });

  it('carries every FAQ answer and every capability from the page', () => {
    for (const item of landingCopy.faq.items) {
      expect(text).toContain(`### ${item.question}\n\n${item.answer}`);
    }
    for (const row of landingCopy.toolkit.rows) {
      expect(text).toContain(`- ${row.capability}. ${row.detail}`);
    }
  });

  it('links to the download, the source and every page as Markdown', () => {
    for (const link of [
      'https://crystal.design/download',
      'https://crystal.design/index.md',
      'https://crystal.design/pricing.md',
      'https://crystal.design/docs.md',
      landingCopy.sourceHref,
    ])
      expect(text).toContain(`](${link})`);
  });

  it('lists every docs page with what it covers', () => {
    for (const { href, page } of listDocPages())
      expect(text).toContain(
        `- [${page.title}](https://crystal.design${href}.md): ${page.description}`,
      );
  });
});
