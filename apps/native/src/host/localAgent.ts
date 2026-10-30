import type { LocalAgentHost, LocalAgentUpdate } from '@repo/product/platform';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
type NativeChannel = { onmessage: (value: unknown) => void };
type ChannelFactory = (onmessage: (value: unknown) => void) => NativeChannel;

type Frame = { requestId: string; sequence: number; payload: Payload };
type Payload = { kind: string } & Record<string, unknown>;

const RPC_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** The helper's header cap (`LOCAL_AGENT_LIMITS.headers`). */
const MAX_HEADERS = 64;
/** Statuses whose Response must carry no body. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
/** Bytes per `String.fromCharCode` call when encoding; well under the argument limit. */
const ENCODE_SLICE = 0x8000;

function agentError(code: string): Error {
  return new Error(`LOCAL_AGENT_${code}`);
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Aborted', 'AbortError');
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += ENCODE_SLICE)
    parts.push(
      String.fromCharCode(...bytes.subarray(offset, offset + ENCODE_SLICE)),
    );
  return btoa(parts.join(''));
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** A structurally valid helper envelope, or null. The payload's own fields are checked by kind. */
function readFrame(value: unknown): Frame | null {
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  const payload = frame.payload as Record<string, unknown> | undefined;
  if (
    frame.version !== 1 ||
    typeof frame.requestId !== 'string' ||
    typeof frame.sequence !== 'number' ||
    typeof payload !== 'object' ||
    payload === null ||
    typeof payload.kind !== 'string'
  )
    return null;
  return frame as unknown as Frame;
}

function stringField(payload: Payload, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw agentError('INVALID_FRAME');
  return value;
}

/** The path below the helper's `/rpc` prefix, with its query. */
function rpcPath(url: URL): string {
  const path = url.pathname.startsWith('/rpc/')
    ? url.pathname.slice('/rpc'.length)
    : url.pathname;
  return path + url.search;
}

/**
 * The on-device design agent, reached through the local AI helper's frames.
 *
 * - `fetch` sends one `agent-rpc` and answers once its head arrives, with a body fed by its
 *   chunks; the helper always sends a head first. A frame out of sequence, or a malformed one,
 *   fails the request and cancels it in the helper.
 * - One native document subscription is shared by every listener. Binding a principal ends the
 *   helper's subscription, so `bindPrincipal` opens a new one while anyone listens. The helper
 *   cannot be told to stop a subscription: with no listener left, writes are dropped here.
 */
export function createNativeLocalAgentHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
): LocalAgentHost {
  const listeners = new Set<(update: LocalAgentUpdate) => void>();
  /** The live subscription's token; a frame of any other is from one that was replaced. */
  let subscription: object | null = null;

  const cancel = (requestId: string) => {
    void invoke('local_agent_rpc_cancel', { requestId }).catch(() => undefined);
  };

  function subscribe() {
    const token = {};
    subscription = token;
    let expected = 0;
    const end = () => {
      if (subscription === token) subscription = null;
    };
    const events = channel((value) => {
      if (subscription !== token) return;
      const frame = readFrame(value);
      // The helper may fail a stream with an unsequenced error when it stops.
      if (
        !frame ||
        (frame.sequence !== expected && frame.payload.kind !== 'error')
      )
        return end();
      expected++;
      const { payload } = frame;
      try {
        if (payload.kind === 'document-agent-update') {
          const update: LocalAgentUpdate = {
            kind: 'update',
            documentId: stringField(payload, 'documentId'),
            update: base64ToBytes(stringField(payload, 'update')),
          };
          for (const listener of listeners) listener(update);
        } else if (payload.kind === 'document-resync-required') {
          const resync: LocalAgentUpdate = {
            kind: 'resync',
            documentId: stringField(payload, 'documentId'),
          };
          for (const listener of listeners) listener(resync);
        } else end();
      } catch {
        end();
      }
    });
    invoke('local_agent_document_subscribe', { channel: events }).catch(end);
  }

  async function documentFrame(frame: Record<string, unknown>) {
    const reply = (await invoke('local_agent_document', { frame })) as
      | Payload
      | undefined;
    if (reply?.kind === 'ok') return;
    throw agentError(
      reply?.kind === 'error' && typeof reply.code === 'string'
        ? reply.code
        : 'INVALID_RESPONSE',
    );
  }

  return {
    async bindPrincipal(principalId) {
      await invoke('local_ai_bind_principal', { principalId });
      if (listeners.size > 0) subscribe();
    },

    async fetch(request) {
      const { signal } = request;
      signal.throwIfAborted();
      const method = request.method.toUpperCase();
      if (!RPC_METHODS.has(method))
        throw new TypeError(`Unsupported method ${request.method}`);
      const headers: Record<string, string> = {};
      let count = 0;
      request.headers.forEach((value, key) => {
        if (count++ < MAX_HEADERS) headers[key] = value;
      });
      const body =
        method === 'GET'
          ? ''
          : bytesToBase64(new Uint8Array(await request.arrayBuffer()));
      signal.throwIfAborted();
      const requestId = `agent-rpc-${crypto.randomUUID()}`;

      return new Promise<Response>((resolve, reject) => {
        let expected = 0;
        let finished = false;
        let sink: ReadableStreamDefaultController<Uint8Array> | null = null;
        let headed = false;

        const settle = () => {
          finished = true;
          signal.removeEventListener('abort', onAbort);
        };
        const fail = (error: unknown) => {
          if (finished) return;
          settle();
          if (headed) sink?.error(error);
          else reject(error);
        };
        const onAbort = () => {
          if (finished) return;
          cancel(requestId);
          fail(abortError(signal));
        };

        const events = channel((value) => {
          if (finished) return;
          const frame = readFrame(value);
          const valid =
            frame !== null &&
            frame.requestId === requestId &&
            (frame.sequence === expected || frame.payload.kind === 'error');
          if (!valid) {
            cancel(requestId);
            return fail(agentError('INVALID_FRAME'));
          }
          expected++;
          const { payload } = frame;
          try {
            if (payload.kind === 'error') {
              return fail(
                agentError(
                  typeof payload.code === 'string'
                    ? payload.code
                    : 'UNAVAILABLE',
                ),
              );
            }
            if (!headed) {
              const status = payload.status;
              if (
                payload.kind !== 'agent-rpc-head' ||
                typeof status !== 'number' ||
                status < 200 ||
                status > 599
              )
                throw agentError('INVALID_FRAME');
              headed = true;
              const stream = NULL_BODY_STATUSES.has(status)
                ? null
                : new ReadableStream<Uint8Array>({
                    start(controller) {
                      sink = controller;
                    },
                    cancel() {
                      if (finished) return;
                      settle();
                      cancel(requestId);
                    },
                  });
              resolve(
                new Response(stream, {
                  status,
                  headers: payload.headers as Record<string, string>,
                }),
              );
              return;
            }
            if (payload.kind === 'agent-rpc-chunk') {
              sink?.enqueue(base64ToBytes(stringField(payload, 'data')));
            } else if (payload.kind === 'agent-rpc-end') {
              settle();
              sink?.close();
            } else throw agentError('INVALID_FRAME');
          } catch (error) {
            cancel(requestId);
            fail(error);
          }
        });

        signal.addEventListener('abort', onAbort, { once: true });
        invoke('local_agent_rpc', {
          request: {
            kind: 'agent-rpc',
            method,
            path: rpcPath(new URL(request.url)),
            headers,
            body,
          },
          requestId,
          channel: events,
        }).catch(fail);
      });
    },

    openDocument(documentId, snapshot) {
      return documentFrame({
        kind: 'document-open',
        documentId,
        snapshot: bytesToBase64(snapshot),
      });
    },

    pushEditorUpdate(documentId, update) {
      return documentFrame({
        kind: 'document-update',
        documentId,
        update: bytesToBase64(update),
      });
    },

    closeDocument(documentId) {
      return documentFrame({ kind: 'document-close', documentId });
    },

    subscribeAgentUpdates(listener) {
      listeners.add(listener);
      if (subscription === null) subscribe();
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
