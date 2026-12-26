import { SITE_URL } from '../../lib/seo';

/** The page an event happened on, in PostHog's own names, so one filter fits all. */
export function pageProperties(path: string) {
  const site = new URL(SITE_URL);
  return {
    $current_url: new URL(path, site).href,
    $host: site.host,
    $pathname: path,
  };
}
