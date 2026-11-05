import {
  LOCAL_AGENT_LIMITS,
  LocalAgentDocumentCommitSchema,
  LocalAgentEditorRequestSchema,
  LocalAgentEditorResultSchema,
  createLocalAgentUpdateAssembler,
  localAgentUpdateParts,
  type LocalAgentEditorError,
  type LocalAgentEditorRequest,
  type LocalAgentEditorResult,
  type LocalAgentUpdatePart,
} from '@repo/api-contracts/local-ai/helper';
import { devTrace } from '@repo/shared';
import {
  LocalAgentEditorRequestError,
  type LocalAgentHost,
  type LocalAgentUpdate,
} from '@repo/product/platform';

type EditorRequestHandler = (
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
) => Promise<LocalAgentEditorResult>;
/** The helper's cap on an editor error's `detail`. */
const MAX_EDITOR_ERROR_DETAIL = 2000;
/** How much of a failed post's error a trace entry keeps. */
const MAX_TRACED_ERROR = 200;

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
/** Backoff for re-opening a subscription that ended without delivering anything. */
const RESUBSCRIBE_MIN_MS = 1000;
const RESUBSCRIBE_MAX_MS = 30_000;

/** A helper failure; `code` is the helper's own (`TOO_LARGE`, `NOT_OPEN`, `UNAVAILABLE`, …). */
function agentError(code: string): Error & { code: string } {
  return Object.assign(new Error(`LOCAL_AGENT_${code}`), { code });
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

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

function errorDetail(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text || 'editor request failed').slice(0, MAX_EDITOR_ERROR_DETAIL);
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
 * - One native document subscription is shared by every listener. Binding the bound principal
 *   again keeps the helper's session; binding another ends it, so `bindPrincipal` then opens a
 *   new subscription and resyncs every document while anyone listens.
 * - A Yjs update too large for one frame travels in `part`s, both ways: editor updates are
 *   split here, agent updates are reassembled here before any listener sees them.
 * - No agent write is lost silently. A write that arrives with no listener marks its document
 *   owed, and the next listener is told to resync it. When the subscription ends while anyone
 *   listens (the helper ended or failed it, or sent a bad frame) it is opened again and every
 *   document seen is resynced, since what was missed in the gap is unknown. Re-opening after a
 *   subscription that delivered nothing backs off, so an unbound helper is not polled hot.
 */
export function createNativeLocalAgentHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
  schedule: (run: () => void, delayMs: number) => void = (run, delayMs) => {
    setTimeout(run, delayMs);
  },
): LocalAgentHost {
  const documentKey = (documentId: string, libraryId?: string) =>
    JSON.stringify([libraryId ?? null, documentId]);
  const listeners = new Set<(update: LocalAgentUpdate) => void>();
  /** The live subscription's token; a frame of any other is from one that was replaced. */
  let subscription: object | null = null;
  /** Documents open here or written by the agent; resynced when a gap's losses are unknown. */
  const seen = new Set<string>();
  /** Open/sync ownership tokens fence an earlier close from a replacement document. */
  const documentOwners = new Map<string, object>();
  /** Identity token also fences a principal changed away and then back to the same id. */
  let principalGeneration = {};
  /** Documents whose agent writes were dropped for want of a listener. */
  const owed = new Set<string>();
  /** Consecutive subscriptions that ended without delivering anything. */
  let barren = 0;
  /** The principal this host last bound; binding it again keeps the helper's session. */
  let boundPrincipal: string | null = null;
  /** Agent updates arriving in parts, per document, until their last part. */
  const agentParts = createLocalAgentUpdateAssembler();
  /** The one handler answering the helper's editor requests, or none. */
  let editorHandler: EditorRequestHandler | null = null;
  /** Owned in-flight requests only; completed and cancelled tokens retain no state. */
  const editorWork = new Map<
    string,
    {
      documentId: string;
      libraryId: string | undefined;
      controller: AbortController;
    }
  >();
  const cancelEditorDocument = (documentId: string) => {
    for (const work of editorWork.values())
      if (work.documentId === documentId)
        work.controller.abort(
          new DOMException('The document closed', 'AbortError'),
        );
  };
  /** Aborts the editor requests the live subscription carried, once it ends or is replaced. */
  let subscriptionRequests = new AbortController();
  const retireSubscriptionRequests = () => {
    subscriptionRequests.abort(
      new DOMException('The agent subscription ended', 'AbortError'),
    );
    subscriptionRequests = new AbortController();
  };

  /**
   * Posts exactly one answer for an editor request. A failed post is the helper's to time out,
   * so it never throws; it is traced, because the agent then sees a timeout for an answer the
   * editor did produce.
   */
  const answerEditorRequest = (
    requestToken: string,
    libraryId: string | undefined,
    op: LocalAgentEditorRequest['op'] | null,
    answer:
      | { result: LocalAgentEditorResult }
      | { error: LocalAgentEditorError },
  ) => {
    void invoke('local_agent_editor_response', {
      requestToken,
      ...(libraryId ? { libraryId } : {}),
      result: 'result' in answer ? answer.result : null,
      error: 'error' in answer ? answer.error : null,
    }).catch((error: unknown) =>
      devTrace('design-agent.local-editor-response-failed', () => ({
        requestToken,
        op,
        answer: 'result' in answer ? 'result' : answer.error.code,
        error: errorDetail(error).slice(0, MAX_TRACED_ERROR),
      })),
    );
  };

  const serveEditorRequest = (
    requestToken: string,
    raw: unknown,
    libraryId: string | undefined,
    signal: AbortSignal,
  ) => {
    const parsed = LocalAgentEditorRequestSchema.safeParse(
      typeof raw === 'object' && raw !== null
        ? { ...raw, ...(libraryId ? { libraryId } : {}) }
        : raw,
    );
    if (!parsed.success)
      return answerEditorRequest(requestToken, libraryId, null, {
        error: { code: 'failed', detail: 'invalid editor request' },
      });
    const handler = editorHandler;
    const op = parsed.data.op;
    if (!handler)
      return answerEditorRequest(requestToken, libraryId, op, {
        error: {
          code: 'unavailable',
          detail: 'the editor is not answering agent requests',
        },
      });
    if (editorWork.has(requestToken) || editorWork.size >= 8)
      return answerEditorRequest(requestToken, libraryId, op, {
        error: {
          code: op === 'capture-page' ? 'capture-busy' : 'failed',
          detail: 'too many editor requests or a duplicate token',
        },
      });
    const work = {
      documentId: documentKey(parsed.data.documentId, libraryId),
      libraryId,
      controller: new AbortController(),
    };
    editorWork.set(requestToken, work);
    const bounded = AbortSignal.any([signal, work.controller.signal]);
    const clean = () => {
      if (editorWork.get(requestToken) === work)
        editorWork.delete(requestToken);
    };
    bounded.addEventListener('abort', clean, { once: true });
    void (async () => {
      try {
        bounded.throwIfAborted();
        const result = await handler(parsed.data, bounded);
        if (bounded.aborted) return;
        // The helper refuses a malformed answer whole: say so here instead.
        const valid =
          result.op === parsed.data.op &&
          LocalAgentEditorResultSchema.safeParse(result).success;
        answerEditorRequest(
          requestToken,
          libraryId,
          op,
          valid
            ? { result }
            : { error: { code: 'failed', detail: 'invalid editor result' } },
        );
      } catch (error) {
        if (bounded.aborted) return;
        answerEditorRequest(requestToken, libraryId, op, {
          error: {
            // A handler refuses with a specific code through the typed error; anything else failed.
            code:
              error instanceof LocalAgentEditorRequestError
                ? error.code
                : 'failed',
            detail: errorDetail(error),
          },
        });
      } finally {
        bounded.removeEventListener('abort', clean);
        clean();
      }
    })();
  };

  const deliver = (update: LocalAgentUpdate) => {
    if (listeners.size === 0) {
      owed.add(documentKey(update.documentId, update.libraryId));
      return;
    }
    for (const listener of listeners) listener(update);
  };

  const resync = (documentIds: Iterable<string>) => {
    for (const key of [...documentIds]) {
      const [libraryId, documentId] = JSON.parse(key) as [
        string | null,
        string,
      ];
      deliver({
        kind: 'resync',
        documentId,
        ...(libraryId ? { libraryId } : {}),
      });
    }
  };

  function subscribe() {
    const token = {};
    subscription = token;
    retireSubscriptionRequests();
    const requests = subscriptionRequests;
    let expected = 0;
    // Parts of a subscription that ended never complete: what they carried is resynced.
    agentParts.clear();
    const end = () => {
      if (subscription !== token) return;
      subscription = null;
      agentParts.clear();
      retireSubscriptionRequests();
      if (listeners.size === 0) {
        for (const documentId of seen) owed.add(documentId);
        return;
      }
      barren = expected === 0 ? barren + 1 : 0;
      const reopen = () => {
        if (subscription !== null || listeners.size === 0) return;
        subscribe();
        resync(seen);
      };
      if (barren === 0) reopen();
      else
        schedule(
          reopen,
          Math.min(RESUBSCRIBE_MAX_MS, RESUBSCRIBE_MIN_MS * 2 ** (barren - 1)),
        );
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
      const { payload } = frame;
      try {
        if (payload.kind === 'document-agent-update') {
          const documentId = stringField(payload, 'documentId');
          const libraryId =
            typeof payload.libraryId === 'string'
              ? payload.libraryId
              : undefined;
          const key = documentKey(documentId, libraryId);
          const bytes = base64ToBytes(stringField(payload, 'update'));
          expected++;
          seen.add(key);
          const part = payload.part as LocalAgentUpdatePart | undefined;
          const update = part ? agentParts.accept(key, part, bytes) : bytes;
          if (payload.commit !== undefined && !update)
            throw new Error('LOCAL_AGENT_UPDATE_COMMIT_BEFORE_LAST_PART');
          if (update) {
            const commit = LocalAgentDocumentCommitSchema.optional().parse(payload.commit);
            deliver({
              kind: 'update',
              documentId,
              update,
              ...(commit ? { commit } : {}),
              ...(libraryId ? { libraryId } : {}),
            });
          }
        } else if (payload.kind === 'document-resync-required') {
          const documentId = stringField(payload, 'documentId');
          const libraryId =
            typeof payload.libraryId === 'string'
              ? payload.libraryId
              : undefined;
          const key = documentKey(documentId, libraryId);
          expected++;
          seen.add(key);
          deliver({
            kind: 'resync',
            documentId,
            ...(libraryId ? { libraryId } : {}),
          });
        } else if (payload.kind === 'editor-request-cancel') {
          const requestToken = stringField(payload, 'requestToken');
          if (
            requestToken.length === 0 ||
            requestToken.length > 512 ||
            Object.keys(payload).length !==
              (payload.libraryId === undefined ? 2 : 3)
          )
            throw agentError('INVALID_FRAME');
          expected++;
          const work = editorWork.get(requestToken);
          if (work?.libraryId === payload.libraryId)
            work?.controller.abort(
              new DOMException('The agent request ended', 'AbortError'),
            );
        } else if (payload.kind === 'editor-request') {
          const requestToken = stringField(payload, 'requestToken');
          if (requestToken.length === 0 || requestToken.length > 512)
            throw agentError('INVALID_FRAME');
          expected++;
          serveEditorRequest(
            requestToken,
            payload.request,
            typeof payload.libraryId === 'string'
              ? payload.libraryId
              : undefined,
            requests.signal,
          );
        } else end();
      } catch {
        end();
      }
    });
    invoke('local_agent_document_subscribe', { channel: events }).catch(end);
  }

  async function documentFrame(
    frame: Record<string, unknown>,
    answer = 'ok',
  ): Promise<Payload> {
    const reply = (await invoke('local_agent_document', { frame })) as
      | Payload
      | undefined;
    if (reply?.kind === answer) return reply;
    throw agentError(
      reply?.kind === 'error' && typeof reply.code === 'string'
        ? reply.code
        : 'INVALID_RESPONSE',
    );
  }

  return {
    async bindPrincipal(principalId) {
      await invoke('local_ai_bind_principal', { principalId });
      if (principalId === null) {
        principalGeneration = {};
        // Unbound: the helper ended the session, its replicas and the subscription. Every
        // document is owed a resync once a principal is bound again.
        boundPrincipal = null;
        subscription = null;
        retireSubscriptionRequests();
        for (const documentId of seen) owed.add(documentId);
        return;
      }
      if (principalId === boundPrincipal) {
        // The helper kept the session; only a subscription that ended needs opening.
        if (listeners.size > 0 && subscription === null) subscribe();
        return;
      }
      principalGeneration = {};
      boundPrincipal = principalId;
      // A new principal's session holds no replicas and ended the old subscription.
      if (listeners.size > 0) {
        subscribe();
        resync(seen);
      } else for (const documentId of seen) owed.add(documentId);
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
        /** Settles once the request is written to the helper; a cancel must never overtake it. */
        let written: Promise<unknown> = Promise.resolve();
        const cancel = () => {
          void written
            .then(() => invoke('local_agent_rpc_cancel', { requestId }))
            .catch(() => undefined);
        };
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
          cancel();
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
            cancel();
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
              const { status, headers } = payload;
              if (
                payload.kind !== 'agent-rpc-head' ||
                typeof status !== 'number' ||
                status < 200 ||
                status > 599 ||
                !isStringRecord(headers)
              )
                throw agentError('INVALID_FRAME');
              const stream = NULL_BODY_STATUSES.has(status)
                ? null
                : new ReadableStream<Uint8Array>({
                    start(controller) {
                      sink = controller;
                    },
                    cancel() {
                      if (finished) return;
                      settle();
                      cancel();
                    },
                  });
              // Built before the request counts as answered: a head the Response refuses
              // rejects the request rather than erroring a body nobody holds.
              const response = new Response(stream, { status, headers });
              headed = true;
              resolve(response);
              return;
            }
            if (payload.kind === 'agent-rpc-chunk') {
              sink?.enqueue(base64ToBytes(stringField(payload, 'data')));
            } else if (payload.kind === 'agent-rpc-end') {
              settle();
              sink?.close();
            } else throw agentError('INVALID_FRAME');
          } catch (error) {
            cancel();
            fail(error);
          }
        });

        signal.addEventListener('abort', onAbort, { once: true });
        written = invoke('local_agent_rpc', {
          request: {
            kind: 'agent-rpc',
            method,
            path: rpcPath(new URL(request.url)),
            headers,
            body,
            ...(request.headers.get('x-crystal-local-library')
              ? { libraryId: request.headers.get('x-crystal-local-library') }
              : {}),
          },
          requestId,
          channel: events,
        });
        written.catch(fail);
      });
    },

    async openDocument(documentId, snapshot, libraryId, options) {
      const key = documentKey(documentId, libraryId);
      cancelEditorDocument(key);
      documentOwners.set(key, {});
      seen.add(key);
      owed.delete(key);
      const reply = await documentFrame({
        kind: 'document-open',
        documentId,
        ...(libraryId ? { libraryId } : {}),
        snapshot: bytesToBase64(snapshot),
        ...(options?.hosted ? { hosted: true } : {}),
      });
      if (reply.legacyHistoryRetained)
        deliver({
          kind: 'legacy-history-retained',
          documentId,
          ...(libraryId ? { libraryId } : {}),
        });
    },

    async pushEditorUpdate(documentId, update, libraryId) {
      if (update.byteLength > LOCAL_AGENT_LIMITS.documentBytes)
        throw agentError('TOO_LARGE');
      const parts = localAgentUpdateParts(update);
      const id = parts.length > 1 ? crypto.randomUUID() : undefined;
      // In order, one at a time: the helper reassembles parts of one id in sequence.
      for (const [index, part] of parts.entries())
        await documentFrame({
          kind: 'document-update',
          documentId,
          ...(libraryId ? { libraryId } : {}),
          update: bytesToBase64(part),
          ...(id ? { part: { id, index, count: parts.length } } : {}),
        });
    },

    async syncDocument(documentId, stateVector, libraryId) {
      const key = documentKey(documentId, libraryId);
      documentOwners.set(key, {});
      seen.add(key);
      owed.delete(key);
      const reply = await documentFrame(
        {
          kind: 'document-sync',
          documentId,
          ...(libraryId ? { libraryId } : {}),
          stateVector: bytesToBase64(stateVector),
        },
        'document-sync-result',
      );
      if (reply.legacyHistoryRetained)
        deliver({
          kind: 'legacy-history-retained',
          documentId,
          ...(libraryId ? { libraryId } : {}),
        });
      return base64ToBytes(stringField(reply, 'stateVector'));
    },

    async closeDocument(documentId, libraryId) {
      const key = documentKey(documentId, libraryId);
      cancelEditorDocument(key);
      const owner = documentOwners.get(key);
      const principal = principalGeneration;
      try {
        // Accepted multipart publication precedes the ACK; keep its prefix and resync
        // ownership alive until that delivery drains, including while close is pending.
        await documentFrame({
          kind: 'document-close',
          documentId,
          ...(libraryId ? { libraryId } : {}),
        });
      } finally {
        if (
          principal === principalGeneration &&
          documentOwners.get(key) === owner
        ) {
          documentOwners.delete(key);
          seen.delete(key);
          owed.delete(key);
          agentParts.forget(key);
        }
      }
    },

    subscribeAgentUpdates(listener) {
      listeners.add(listener);
      if (subscription === null) subscribe();
      if (owed.size > 0) {
        const missed = [...owed];
        owed.clear();
        // After the caller holds its unsubscribe, as a write would arrive.
        queueMicrotask(() => {
          for (const key of missed) {
            const [libraryId, documentId] = JSON.parse(key) as [
              string | null,
              string,
            ];
            if (listeners.has(listener))
              listener({
                kind: 'resync',
                documentId,
                ...(libraryId ? { libraryId } : {}),
              });
            else owed.add(key);
          }
        });
      }
      return () => {
        listeners.delete(listener);
      };
    },

    handleEditorRequests(handler) {
      editorHandler = handler;
      return () => {
        if (editorHandler === handler) editorHandler = null;
      };
    },
  };
}
