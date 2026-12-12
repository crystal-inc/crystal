import { parseDownloadEvent } from '../../../lib/download-event';
import { finishDownloadEvents } from '../../../server/downloads/download-events-runtime';
import { recordDownloadEvent } from '../../../server/downloads/record-download-event';
import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';

function response(status: number) {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return response(body.status);

  const details = parseDownloadEvent(body.value);
  if (!details) return response(400);

  finishDownloadEvents(recordDownloadEvent(request, details));
  return response(204);
}
