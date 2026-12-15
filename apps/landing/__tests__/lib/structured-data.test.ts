import { describe, expect, it } from 'vitest';
import { findDocPage } from '../../src/content/docs/pages';
import { landingCopy } from '../../src/content/landing-copy';
import {
  docStructuredData,
  landingStructuredData,
} from '../../src/lib/structured-data';

const node = (type: string) =>
  landingStructuredData('en')['@graph'].find(
    (entry) => entry['@type'] === type,
  ) as Record<string, unknown>;

describe('landing structured data', () => {
  it('describes Crystal as a free macOS design app, with its features', () => {
    const app = node('SoftwareApplication');
    expect(app.name).toBe('Crystal');
    expect(app.operatingSystem).toBe('macOS');
    expect(app.applicationCategory).toBe('DesignApplication');
    expect(app.offers).toEqual({
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    });
    expect(app.featureList).toEqual(
      landingCopy.toolkit.rows.map((row) => row.capability),
    );
  });

  it('answers the same questions the page shows', () => {
    const faq = node('FAQPage');
    expect(faq.mainEntity).toEqual(
      landingCopy.faq.items.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer },
      })),
    );
  });

  it('ties the site and the app to one publisher', () => {
    const publisher = { '@id': node('Organization')['@id'] };
    expect(node('WebSite').publisher).toEqual(publisher);
    expect(node('SoftwareApplication').publisher).toEqual(publisher);
    expect(node('Organization').sameAs).toEqual([
      landingCopy.sourceHref,
      landingCopy.xHref,
    ]);
  });
});

describe('docs structured data', () => {
  const entry = findDocPage('agents', 'connect-your-agent');
  if (!entry) throw new Error('The docs page under test is not registered.');

  it('describes the page as an article of the docs, in its language', () => {
    const graph = docStructuredData('ja', entry)['@graph'];
    const article = graph.find((item) => item['@type'] === 'TechArticle');
    expect(article).toMatchObject({
      url: 'https://crystal.design/ja/docs/agents/connect-your-agent',
      inLanguage: 'ja',
      publisher: { '@id': 'https://crystal.design/#organization' },
    });
  });

  it('gives the trail the header shows: docs, section, page', () => {
    const graph = docStructuredData('en', entry)['@graph'];
    const trail = graph.find((item) => item['@type'] === 'BreadcrumbList');
    expect(trail?.itemListElement).toEqual([
      {
        '@type': 'ListItem',
        position: 1,
        name: landingCopy.docs.title,
        item: 'https://crystal.design/docs',
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: entry.section.title,
        item: 'https://crystal.design/docs#agents',
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: entry.page.title,
        item: 'https://crystal.design/docs/agents/connect-your-agent',
      },
    ]);
  });
});
