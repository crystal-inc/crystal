import { analyticsOptOut } from '../../../server/analytics/analytics-opt-out';
import { analyticsResponse } from '../../../server/analytics/analytics-response';

/** Some clients send privacy headers without exposing them to JavaScript. */
export function GET(request: Request): Response {
  if (analyticsOptOut(request)) return analyticsResponse(204);
  return new Response(null, {
    status: 302,
    headers: {
      location: 'https://cloud.umami.is/script.js',
      'cache-control': 'no-store',
    },
  });
}
