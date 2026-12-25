import { parseDownloadEvent } from '../../../lib/download-event';
import { analyticsResponse } from '../../../server/analytics/analytics-response';
import { finishAnalyticsWork } from '../../../server/analytics/analytics-runtime';
import { recordDownloadEvent } from '../../../server/downloads/record-download-event';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return analyticsResponse(body.status);

  const details = parseDownloadEvent(body.value);
  if (!details) return analyticsResponse(400);

  finishAnalyticsWork(recordDownloadEvent(request, details));
  return analyticsResponse(204);
}
