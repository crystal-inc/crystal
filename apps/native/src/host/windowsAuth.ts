import { invoke } from '@tauri-apps/api/core';

type AuthReply = Readonly<{ status: number; body: string }>;

/**
 * WebView2 gives packaged assets an HTTP origin. Only the main window can
 * use this operation. Rust selects the server, routes and request headers.
 */
export async function fetchWindowsAuth(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const request = new Request(input, init);
  request.signal.throwIfAborted();
  const body = request.body === null ? null : await request.text();
  request.signal.throwIfAborted();
  const { status, body: result } = await invoke<AuthReply>(
    'native_auth_request',
    {
      url: request.url,
      method: request.method,
      authorization: request.headers.get('authorization'),
      body,
    },
  );
  // An IPC request can outlive a session change. Never publish its late reply.
  request.signal.throwIfAborted();
  return new Response(status === 204 || status === 205 ? null : result, {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
