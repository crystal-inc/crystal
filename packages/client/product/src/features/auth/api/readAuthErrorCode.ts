/**
 * The code of a refused auth or account request: the server's `{ error: <code> }` body, or
 * `AUTH_HTTP_<status>` when the answer is not the server's own (a proxy page, an empty body).
 */
export async function readAuthErrorCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === 'object') {
      const code = (body as Record<string, unknown>).error;
      if (typeof code === 'string' && code.length > 0 && code.length <= 128) {
        return code;
      }
    }
  } catch {
    // Not JSON: the answer came from something in front of the server, not the server itself.
  }
  return `AUTH_HTTP_${response.status}`;
}
