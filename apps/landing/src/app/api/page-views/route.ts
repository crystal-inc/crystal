import { parsePageViewEvent } from '../../../lib/page-view-event';
import { SITE_URL } from '../../../lib/seo';
import { analyticsResponse } from '../../../server/analytics/analytics-response';
import { finishAnalyticsWork } from '../../../server/analytics/analytics-runtime';
import { captureLandingEvent } from '../../../server/analytics/capture-landing-event';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

/** A landing page view, sent to PostHog as its own `$pageview`. */
export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return analyticsResponse(body.status);

  const view = parsePageViewEvent(body.value);
  if (!view) return analyticsResponse(400);

  const site = new URL(SITE_URL);
  finishAnalyticsWork(
    captureLandingEvent(request, {
      event: '$pageview',
      pageId: view.pageId,
      attribution: view.attribution,
      locale: view.locale,
      properties: {
        $current_url: new URL(view.path, site).href,
        $host: site.host,
        $pathname: view.path,
      },
    }),
  );
  return analyticsResponse(204);
}
