import {
  acquisitionSource,
  type VisitAttribution,
} from '../../lib/visit-attribution';
import { landingAnalyticsSettings } from './analytics-runtime';

export type LandingCapture = {
  readonly event: string;
  /** The page view's random id: the visitor when no salt is configured. */
  readonly pageId: string;
  readonly attribution: VisitAttribution;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly timestamp?: string;
};

/**
 * One day's visitor: a keyed hash of the day, address and browser, the way
 * cookieless counters work. Nothing is stored on the device, the address
 * never leaves the Worker, and the next day the same visitor is someone new.
 */
export async function dailyVisitorId(
  salt: string,
  day: string,
  address: string,
  userAgent: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${day}\n${address}\n${userAgent}`),
  );
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `v_${hex}`;
}

function country(request: Request): string | undefined {
  const value = request.headers.get('cf-ipcountry')?.toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) && value !== 'XX'
    ? value
    : undefined;
}

function attributionProperties(attribution: VisitAttribution) {
  return {
    $referring_domain: attribution.referringDomain ?? '$direct',
    acquisition_source: acquisitionSource(attribution),
    ...(attribution.utmSource ? { utm_source: attribution.utmSource } : {}),
    ...(attribution.utmMedium ? { utm_medium: attribution.utmMedium } : {}),
    ...(attribution.utmCampaign
      ? { utm_campaign: attribution.utmCampaign }
      : {}),
  };
}

/** Sends one anonymous landing event to PostHog; never fails its caller. */
export async function captureLandingEvent(
  request: Request,
  capture: LandingCapture,
): Promise<void> {
  if (
    request.headers.get('dnt') === '1' ||
    request.headers.get('sec-gpc') === '1'
  )
    return;

  try {
    const settings = landingAnalyticsSettings();
    if (!settings) return;

    const timestamp = capture.timestamp ?? new Date().toISOString();
    const address = request.headers.get('cf-connecting-ip');
    const distinctId =
      settings.visitorSalt && address
        ? await dailyVisitorId(
            settings.visitorSalt,
            timestamp.slice(0, 10),
            address,
            request.headers.get('user-agent') ?? '',
          )
        : capture.pageId;
    const where = country(request);

    await fetch(settings.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: settings.token,
        event: capture.event,
        distinct_id: distinctId,
        timestamp,
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          page_id: capture.pageId,
          ...attributionProperties(capture.attribution),
          ...(where ? { country: where } : {}),
          ...capture.properties,
        },
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Analytics never stands in the way of the page or a download.
  }
}
