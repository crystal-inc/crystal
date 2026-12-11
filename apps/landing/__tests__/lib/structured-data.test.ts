import { describe, expect, it } from 'vitest';
import { landingCopy } from '../../src/content/landing-copy';
import { landingStructuredData } from '../../src/lib/structured-data';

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
