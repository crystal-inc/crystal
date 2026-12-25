/**
 * Where a visit came from, in aggregate terms only: the referring site's
 * domain and the campaign's UTM tags from the first page.
 */
export type VisitAttribution = {
  readonly referringDomain?: string;
  readonly utmSource?: string;
  readonly utmMedium?: string;
  readonly utmCampaign?: string;
};

// Require a DNS suffix so a numeric host cannot become the referring domain.
const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/;
const tagPattern = /^[a-z0-9._-]{1,64}$/;
const ipv4Pattern = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function tag(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const normalized = value.trim().toLowerCase();
  return tagPattern.test(normalized) && !ipv4Pattern.test(normalized)
    ? normalized
    : undefined;
}

function domain(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const normalized = value.toLowerCase().replace(/^www\./, '');
  return domainPattern.test(normalized) ? normalized : undefined;
}

/** Keep only the public site that referred the visitor. */
export function referringSite(hostname: string, referrer: string) {
  if (!referrer || referrer.startsWith('/')) return;
  try {
    const from = new URL(referrer);
    if (from.protocol !== 'https:' && from.protocol !== 'http:') return;
    const name = domain(from.hostname);
    if (!name || name === domain(hostname)) return;
    return { domain: name, origin: `${from.protocol}//${name}` };
  } catch {
    return;
  }
}

export function readVisitAttribution(
  location: Pick<Location, 'hostname' | 'search'>,
  referrer: string,
): VisitAttribution {
  const query = new URLSearchParams(location.search);
  return parseVisitAttribution({
    referringDomain: referringSite(location.hostname, referrer)?.domain,
    utmSource: query.get('utm_source'),
    utmMedium: query.get('utm_medium'),
    utmCampaign: query.get('utm_campaign'),
  });
}

export function campaignTags(
  attribution: VisitAttribution,
): Record<string, string> {
  return {
    ...(attribution.utmSource ? { utm_source: attribution.utmSource } : {}),
    ...(attribution.utmMedium ? { utm_medium: attribution.utmMedium } : {}),
    ...(attribution.utmCampaign
      ? { utm_campaign: attribution.utmCampaign }
      : {}),
  };
}

/** Read at the server boundary: anything not a plain domain or tag is dropped. */
export function parseVisitAttribution(value: unknown): VisitAttribution {
  if (typeof value !== 'object' || value === null) return {};
  const fields = value as Record<string, unknown>;
  const attribution = {
    referringDomain: domain(fields.referringDomain),
    utmSource: tag(fields.utmSource),
    utmMedium: tag(fields.utmMedium),
    utmCampaign: tag(fields.utmCampaign),
  };
  return Object.fromEntries(
    Object.entries(attribution).filter(([, field]) => field !== undefined),
  );
}

const CHANNELS: readonly (readonly [RegExp, string])[] = [
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, 'x'],
  [/(^|\.)github\.com$/, 'github'],
  [/(^|\.)news\.ycombinator\.com$/, 'hackernews'],
  [/(^|\.)reddit\.com$/, 'reddit'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
  [/(^|\.)producthunt\.com$/, 'producthunt'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(facebook\.com|instagram\.com|threads\.net)$/, 'meta'],
  [/(^|\.)bsky\.app$/, 'bluesky'],
  [/(^|\.)(chatgpt\.com|openai\.com|claude\.ai|perplexity\.ai)$/, 'ai-chat'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)(bing\.com|duckduckgo\.com)$/, 'search'],
];

/** Campaign tags written by hand, named as the referrer's channel is. */
const UTM_ALIASES = new Map([
  ['twitter', 'x'],
  ['hn', 'hackernews'],
  ['ph', 'producthunt'],
]);

/** Second-level labels under a country code, as in `bbc.co.uk`. */
const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'gov', 'net', 'org']);

/**
 * The site's own name, so a tagged and an untagged link from one site count
 * as one source: `app.weboreel.com` is `weboreel`. A short name is a domain
 * hack and keeps its ending: `me.muz.li` is `muzli`, as its tag spells it.
 */
function siteName(domain: string): string {
  const labels = domain.split('.');
  const suffix = labels.length > 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 2 : 1;
  const name = labels.at(-suffix - 1) ?? domain;
  return suffix === 2 || name.length > 3 ? name : `${name}${labels.at(-1)}`;
}

/** The channel a domain belongs to, else the site's own name. */
function domainSource(domain: string): string {
  return (
    CHANNELS.find(([pattern]) => pattern.test(domain))?.[1] ?? siteName(domain)
  );
}

/**
 * One source per visit for the dashboard: the campaign's own tag first,
 * then the channel or site the referring domain belongs to.
 */
export function acquisitionSource(attribution: VisitAttribution): string {
  const tag = attribution.utmSource;
  if (tag) {
    if (tag.includes('.') && domainPattern.test(tag)) return domainSource(tag);
    return UTM_ALIASES.get(tag) ?? tag;
  }
  const from = attribution.referringDomain;
  return from ? domainSource(from) : 'direct';
}
