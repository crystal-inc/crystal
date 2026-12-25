import { parsePageViewEvent } from '../../../lib/page-view-event';
import { analyticsResponse } from '../../../server/analytics/analytics-response';
import { finishAnalyticsWork } from '../../../server/analytics/analytics-runtime';
import { captureLandingEvent } from '../../../server/analytics/capture-landing-event';
import { pageProperties } from '../../../server/analytics/page-properties';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

/** A landing page view, sent to PostHog as its own `$pageview`. */
export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return analyticsResponse(body.status);

  const view = parsePageViewEvent(body.value);
  if (!view) return analyticsResponse(400);

  finishAnalyticsWork(
    captureLandingEvent(request, {
      event: '$pageview',
      pageId: view.pageId,
      attribution: view.attribution,
      locale: view.locale,
      properties: pageProperties(view.path),
    }),
  );
  return analyticsResponse(204);
}
