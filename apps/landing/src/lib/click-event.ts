import { countedPath } from './page-view-event';
import { parseVisitDetails, type VisitDetails } from './visit-details';

const DOWNLOAD_PLACEMENTS = [
  'download-section',
  'footer',
  'hero',
  'navigation',
  'pricing',
] as const;
const WAITLIST_PLACEMENTS = ['download-section', 'download-page'] as const;
const OUTBOUND_PLACEMENTS = [
  'contact',
  'footer',
  'hero',
  'navigation',
  'pricing',
] as const;
const DESTINATIONS = ['github', 'github-issues', 'x'] as const;

export type DownloadPlacement = (typeof DOWNLOAD_PLACEMENTS)[number];
export type WaitlistPlacement = (typeof WAITLIST_PLACEMENTS)[number];
export type OutboundPlacement = (typeof OUTBOUND_PLACEMENTS)[number];
export type OutboundDestination = (typeof DESTINATIONS)[number];

export type ClickEvent =
  | { event: 'download_cta_clicked'; placement: DownloadPlacement }
  | { event: 'waitlist_link_clicked'; placement: WaitlistPlacement }
  | {
      event: 'outbound_link_clicked';
      placement: OutboundPlacement;
      destination: OutboundDestination;
    };

function oneOf<T extends string>(
  values: readonly T[],
  value: unknown,
): T | undefined {
  return values.find((known) => known === value);
}

function parseClick(body: Record<string, unknown>): ClickEvent | undefined {
  const { event } = body;
  if (event === 'download_cta_clicked') {
    const placement = oneOf(DOWNLOAD_PLACEMENTS, body.placement);
    return placement && { event, placement };
  }
  if (event === 'waitlist_link_clicked') {
    const placement = oneOf(WAITLIST_PLACEMENTS, body.placement);
    return placement && { event, placement };
  }
  if (event === 'outbound_link_clicked') {
    const placement = oneOf(OUTBOUND_PLACEMENTS, body.placement);
    const destination = oneOf(DESTINATIONS, body.destination);
    return placement && destination && { event, placement, destination };
  }
}

/**
 * A click counts without its page too: invitation pages keep their path to
 * themselves, and a tab opened before a deploy does not send one.
 */
export function parseClickEvent(
  body: Record<string, unknown>,
): { click: ClickEvent; visit: VisitDetails; path?: string } | undefined {
  const click = parseClick(body);
  const visit = parseVisitDetails(body);
  return click && visit && { click, visit, path: countedPath(body.path) };
}

/** The sites whose clicks are counted, by the link's address. */
export function outboundDestination(
  href: string,
): OutboundDestination | undefined {
  const url = URL.parse(href);
  if (url?.hostname === 'x.com') return 'x';
  if (url?.hostname !== 'github.com') return;
  return url.pathname.includes('/issues/') ? 'github-issues' : 'github';
}
