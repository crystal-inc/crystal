import type { MetadataRoute } from 'next';
import { SITE_URL } from '../lib/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  // Only canonical public pages. Do not invent a fresh lastmod on every request.
  return ['/', '/waitlist', '/download', '/privacy', '/terms'].map((path) => ({
    url: `${SITE_URL}${path}`,
  }));
}
