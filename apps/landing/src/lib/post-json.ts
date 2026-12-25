/** Posts a form to the site's own API. A lost or unreadable answer is a failure. */
export async function postJson(path: string, body: object) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const value: unknown = await response.json();
    return { ok: response.ok, value };
  } catch {
    return { ok: false, value: null };
  }
}

/** The `error` code an API of ours answers a failure with. */
export function responseErrorCode(value: unknown): string | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof value.error === 'string'
  ) {
    return value.error;
  }
}
