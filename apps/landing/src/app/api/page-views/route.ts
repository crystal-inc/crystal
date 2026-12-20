import { parsePageViewEvent } from '../../../lib/page-view-event';
import { SITE_URL } from '../../../lib/seo';
import { finishAnalyticsWork } from '../../../server/analytics/analytics-runtime';
import { captureLandingEvent } from '../../../server/analytics/capture-landing-event';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

function response(status: number) {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

/** A landing page view, sent to PostHog as its own `$pageview`. */
export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return response(body.status);

  const view = parsePageViewEvent(body.value);
  if (!view) return response(400);

  const site = new URL(SITE_URL);
  finishAnalyticsWork(
    captureLandingEvent(request, {
      event: '$pageview',
      pageId: view.pageId,
      attribution: view.attribution,
      properties: {
        $current_url: new URL(view.path, site).href,
        $host: site.host,
        $pathname: view.path,
      },
    }),
  );
  return response(204);
}
