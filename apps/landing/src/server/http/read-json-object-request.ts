export type ReadJsonObjectRequestResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly code: 'INVALID_JSON' | 'PAYLOAD_TOO_LARGE';
    };

function contentLengthExceedsLimit(
  request: Request,
  maxBodyBytes: number,
): boolean {
  const value = request.headers.get('content-length');
  if (value === null) return false;

  const length = Number(value);
  return Number.isFinite(length) && length > maxBodyBytes;
}

async function readBodyWithinLimit(
  request: Request,
  maxBodyBytes: number,
): Promise<string | null> {
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      byteLength += value.byteLength;
      if (byteLength > maxBodyBytes) {
        try {
          await reader.cancel();
        } catch {
          // The response is still a payload-limit failure if cancellation fails.
        }
        return null;
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(body);
}

export async function readJsonObjectRequest(
  request: Request,
  maxBodyBytes: number,
): Promise<ReadJsonObjectRequestResult> {
  if (contentLengthExceedsLimit(request, maxBodyBytes)) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE' };
  }

  const body = await readBodyWithinLimit(request, maxBodyBytes);
  if (body === null) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE' };
  }

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, code: 'INVALID_JSON' };
  }

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, code: 'INVALID_JSON' };
  }

  return { ok: true, value: value as Record<string, unknown> };
}
