import { getCopy } from '../content/i18n';
import { LOCALE_INFO, type Locale } from '../i18n/locales';
import { SITE_URL, siteUrl } from './seo';

/**
 * The landing's schema.org graph, as search engines and AI answer engines
 * read it: who makes Crystal, the site, the app itself and the questions the
 * page answers. Every fact comes from the copy the page shows, so the two
 * cannot disagree.
 */
export function landingStructuredData(locale: Locale) {
  const copy = getCopy(locale);
  const home = siteUrl('/', locale);
  const inLanguage = LOCALE_INFO[locale].tag;
  const organization = {
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: copy.brandName,
    url: `${SITE_URL}/`,
    logo: `${SITE_URL}/icon.svg`,
    sameAs: [copy.sourceHref, copy.xHref],
  };
  const website = {
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: copy.brandName,
    alternateName: 'crystal.design',
    url: `${SITE_URL}/`,
    description: copy.metadataDescription,
    inLanguage,
    publisher: { '@id': organization['@id'] },
  };
  const application = {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#app`,
    name: copy.brandName,
    description: copy.metadataDescription,
    url: home,
    inLanguage,
    applicationCategory: 'DesignApplication',
    operatingSystem: 'macOS',
    downloadUrl: siteUrl('/download', locale),
    screenshot: `${SITE_URL}/og.jpg`,
    license: 'https://www.gnu.org/licenses/agpl-3.0.html',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    featureList: copy.toolkit.rows.map((row) => row.capability),
    publisher: { '@id': organization['@id'] },
  };
  const faq = {
    '@type': 'FAQPage',
    '@id': `${home}#faq`,
    inLanguage,
    mainEntity: copy.faq.items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
  return {
    '@context': 'https://schema.org',
    '@graph': [organization, website, application, faq],
  };
}
