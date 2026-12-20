/**
 * Where a visit came from, in aggregate terms only: the referring site's
 * domain (never its URL) and the campaign's UTM tags. The browser keeps
 * `document.referrer` across the landing's client-side navigation, so a
 * visit carries its origin to the download page without storing anything.
 */
export type VisitAttribution = {
  readonly referringDomain?: string;
  readonly utmSource?: string;
  readonly utmMedium?: string;
  readonly utmCampaign?: string;
};

const domainPattern = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const tagPattern = /^[a-z0-9._-]{1,64}$/;

function tag(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const normalized = value.trim().toLowerCase();
  return tagPattern.test(normalized) ? normalized : undefined;
}

function domain(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const normalized = value.toLowerCase().replace(/^www\./, '');
  return domainPattern.test(normalized) ? normalized : undefined;
}

/** Read in the browser: a referrer from the site itself is no origin. */
export function readVisitAttribution(
  location: Pick<Location, 'hostname' | 'search'>,
  referrer: string,
): VisitAttribution {
  const query = new URLSearchParams(location.search);
  let referringDomain: string | undefined;
  try {
    const from = referrer ? new URL(referrer).hostname : '';
    if (from && from !== location.hostname) referringDomain = domain(from);
  } catch {
    referringDomain = undefined;
  }
  return parseVisitAttribution({
    referringDomain,
    utmSource: query.get('utm_source'),
    utmMedium: query.get('utm_medium'),
    utmCampaign: query.get('utm_campaign'),
  });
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
const UTM_ALIASES: Readonly<Record<string, string>> = {
  twitter: 'x',
  'x.com': 'x',
  hn: 'hackernews',
  ph: 'producthunt',
};

/**
 * One source per visit for the dashboard: the campaign's own tag first,
 * then the channel the referring domain belongs to, then the domain itself.
 */
export function acquisitionSource(attribution: VisitAttribution): string {
  if (attribution.utmSource) {
    return UTM_ALIASES[attribution.utmSource] ?? attribution.utmSource;
  }
  const from = attribution.referringDomain;
  if (!from) return 'direct';
  return CHANNELS.find(([pattern]) => pattern.test(from))?.[1] ?? from;
}
