import { UmamiAnalytics } from '../components/umami-analytics';
import { LandingPage } from '../components/landing-page';
import { landingCopy } from '../content/landing-copy';
import { pageMetadata, SITE_URL } from '../lib/seo';

export const metadata = pageMetadata(
  '/',
  landingCopy.metadataTitle,
  landingCopy.metadataDescription,
);

const website = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': `${SITE_URL}/#website`,
  name: 'Crystal',
  alternateName: 'crystal.design',
  url: `${SITE_URL}/`,
  description: landingCopy.metadataDescription,
  inLanguage: 'en',
};

export default function Page() {
  return (
    <>
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(website).replace(/</g, '\\u003c'),
        }}
      />
      <LandingPage />
      <UmamiAnalytics />
    </>
  );
}
