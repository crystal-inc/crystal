import { parseDownloadEvent } from '../../../lib/download-event';
import { finishDownloadEvents } from '../../../server/downloads/download-events-runtime';
import { recordDownloadEvent } from '../../../server/downloads/record-download-event';
import { readJsonObjectRequest } from '../../../server/http/read-json-object-request';

function response(status: number) {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return response(403);

  const contentType = request.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim();
  if (contentType !== 'application/json') return response(415);

  const body = await readJsonObjectRequest(request, 1024);
  if (!body.ok) return response(body.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400);

  const details = parseDownloadEvent(body.value);
  if (!details) return response(400);

  finishDownloadEvents(recordDownloadEvent(request, details));
  return response(204);
}
