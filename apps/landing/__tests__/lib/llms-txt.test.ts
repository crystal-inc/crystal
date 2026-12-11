import { describe, expect, it } from 'vitest';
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

  it('links to the download, pricing, docs and the source', () => {
    for (const link of [
      'https://crystal.design/download',
      'https://crystal.design/pricing',
      'https://crystal.design/docs',
      landingCopy.sourceHref,
    ])
      expect(text).toContain(`](${link})`);
  });
});
