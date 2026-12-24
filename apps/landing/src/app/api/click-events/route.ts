import { parseClickEvent } from '../../../lib/click-event';
import { analyticsResponse } from '../../../server/analytics/analytics-response';
import { finishAnalyticsWork } from '../../../server/analytics/analytics-runtime';
import { captureLandingEvent } from '../../../server/analytics/capture-landing-event';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

/** A click on a download, waitlist or outbound link, sent to PostHog. */
export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return analyticsResponse(body.status);

  const parsed = parseClickEvent(body.value);
  if (!parsed) return analyticsResponse(400);

  const { event, ...properties } = parsed.click;
  finishAnalyticsWork(
    captureLandingEvent(request, { event, properties, ...parsed.visit }),
  );
  return analyticsResponse(204);
}
