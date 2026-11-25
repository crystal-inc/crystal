/**
 * Opt-in raw answers for RPC calls whose result is too large to decode on the
 * main thread. A call made with {@link rawResponseBodyContext} keeps the
 * whole transport — authentication, headers, interceptors, cancellation — and
 * its error handling: a failed call still throws the typed `ORPCError`. Only a
 * successful JSON answer is taken as bytes instead of being parsed, so the
 * caller can decode it elsewhere (`decodeRpcResponseBody`, e.g. in a
 * background task).
 *
 * Every RPC link's `fetch` passes its response through
 * {@link takeRawResponseBody}; a call that did not opt in is unaffected.
 */
import type { ClientContext } from '@orpc/client';

const RAW_RESPONSE_BODY = Symbol('crystal.rawResponseBody');

interface RawResponseBodyHolder {
  bytes: ArrayBuffer | null;
}

/** What an opted-in call answered: its undecoded body, or its value. */
export type RawRpcAnswer<T> =
  | { readonly kind: 'body'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'value'; readonly value: T };

/** The context a call passes to take its successful answer as raw bytes. */
function rawResponseBodyContext(holder: RawResponseBodyHolder): ClientContext {
  return { [RAW_RESPONSE_BODY]: holder };
}

/** An oRPC answer the codec decodes to `null`; the bytes went to the holder. */
const DIVERTED = '{"json":null}';

/**
 * A link's `fetch` hook: when the call opted in and succeeded with a JSON
 * body, read the body into the call's holder and answer a stand-in. Any other
 * response (an error, a stream, a form) passes through untouched.
 */
export async function takeRawResponseBody(
  response: Response,
  options: { readonly context?: ClientContext },
): Promise<Response> {
  const holder = options.context?.[RAW_RESPONSE_BODY] as
    | RawResponseBodyHolder
    | undefined;
  if (!holder || !response.ok) return response;
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return response;
  holder.bytes = await response.arrayBuffer();
  return new Response(DIVERTED, {
    status: response.status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Make an RPC call that answers its body undecoded. `call` receives the
 * context to pass in the call's options.
 */
export async function callForRawResponseBody<T>(
  call: (context: ClientContext) => Promise<T>,
): Promise<RawRpcAnswer<T>> {
  const holder: RawResponseBodyHolder = { bytes: null };
  const value = await call(rawResponseBodyContext(holder));
  return holder.bytes
    ? { kind: 'body', bytes: holder.bytes }
    : { kind: 'value', value };
}
