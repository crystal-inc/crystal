import Script from 'next/script';

const UMAMI_DOMAINS = ['crystal.design'] as const;
const UMAMI_WEBSITE_ID = '7c9f243d-3603-4929-8733-2999b1dfeed7';

export function UmamiAnalytics() {
  if (process.env.NODE_ENV !== 'production') return null;

  return (
    <Script
      data-domains={UMAMI_DOMAINS.join(',')}
      data-do-not-track='true'
      data-exclude-hash='true'
      data-website-id={UMAMI_WEBSITE_ID}
      id='umami-analytics'
      src='https://cloud.umami.is/script.js'
      strategy='afterInteractive'
    />
  );
}
