import type { Metadata } from 'next';

export const SITE_URL = 'https://crystal.design';

/** Keep each page's search and social identity together; nested metadata replaces parents. */
export function pageMetadata(
  path: string,
  title: string,
  description: string,
): Metadata {
  const url = `${SITE_URL}${path}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      url,
      siteName: 'Crystal',
      locale: 'en_US',
      title,
      description,
      images: [
        {
          url: `${SITE_URL}/og.jpg`,
          width: 1200,
          height: 630,
          alt: 'Meet Crystal — join the waitlist',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [`${SITE_URL}/og.jpg`],
    },
  };
}
