import { beginLookDelivery } from './detached-render-worker/lookResponseWire';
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
  type LocalAgentEditorWorkObserver,
  type LocalAgentEditorWorkObservation,
  type LocalAgentUpdatePart,
} from '@repo/api-contracts/local-ai/helper';
import { base64ToBytes, bytesToBase64, devTrace } from '@repo/shared';
import {
  LocalAgentEditorRequestError,
  type LocalAgentHost,
  type LocalAgentReplica,
  type LocalAgentUpdate,
} from '@repo/product/platform';

type EditorRequestHandler = (
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
  observe?: LocalAgentEditorWorkObserver,
) => Promise<LocalAgentEditorResult>;
/** The helper's cap on an editor error's `detail`. */
const MAX_EDITOR_ERROR_DETAIL = 2000;
/** How much of a failed post's error a trace entry keeps. */
const MAX_TRACED_ERROR = 200;
/** Diagnostic threshold only; never changes request admission or deadlines. */
const SLOW_EDITOR_RESPONSE_MS = 1000;
const WORK_STAGES = new Set([
  'geometry',
  'parse',
  'build',
  'fonts',
  'images',
  'snapshot',
  'live-capture',
  'resources',
  'export',
  'png',
  'disposal',
  'preflight',
  'session',
  'apply',
  'settle',
]);
const WORK_STATES = new Set([
  'started',
  'progress',
  'completed',
  'failed',
  'cancelled',
]);
const WORK_METRICS = [
  'itemCount',
  'itemIndex',
  'byteCount',
  'pixelCount',
  'slowestItemMs',
  'budgetMs',
  'remainingMs',
  'invocationMs',
  'awaitedMs',
] as const;
const boundedMetric = (value: number) =>
  Number.isFinite(value)
    ? Math.min(1_000_000_000_000, Math.max(0, Math.round(value)))
    : 0;
type EditorFailureKind =
  | 'handler-exception'
  | 'invalid-result'
  | 'empty-scope'
  | 'nothing-painted'
  | 'too-large'
  | 'renderer-unavailable'
  | 'render-failed'
  | 'timeout'
  | 'busy';
type EditorDiagnosticPhase =
  | 'webview-received'
  | 'work-stage'
  | 'handler-aborted'
  | 'handler-failed'
  | 'response-failed'
  | 'slow-response';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown> | Uint8Array,
  options?: { headers: Record<string, string> },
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

/** The receiver enforces the same decoded-byte limits on the wire. */
function encodePayload(bytes: Uint8Array, maxBytes: number): string {
  if (bytes.byteLength > maxBytes) throw agentError('TOO_LARGE');
  return bytesToBase64(bytes);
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
  const firstParts = new Set<
    (documentId: string, libraryId?: string) => void
  >();
  /** The live subscription's token; a frame of any other is from one that was replaced. */
  let subscription: object | null = null;
  /** Documents open here or written by the agent; resynced when a gap's losses are unknown. */
  const seen = new Set<string>();
  /** Open/sync ownership tokens fence an earlier close from a replacement document. */
  const documentOwners = new Map<
    string,
    { principal: object; preparation?: AbortSignal }
  >();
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
  // A refused close is still owed. Only transport identity survives, never
  // a document or a listener. The next contact retries each outstanding close.
  const abandoned = new Map<string, () => Promise<void>>();
  const retryAbandoned = (key?: string) => {
    let own: Promise<void> | undefined;
    for (const [id, close] of abandoned) {
      const closing = close();
      if (id === key) own = closing;
    }
    return own;
  };
  const retired = (key: string) =>
    documentOwners.get(key)?.preparation?.aborted === true;
  const forgetDocument = (key: string) => {
    documentOwners.delete(key);
    seen.delete(key);
    owed.delete(key);
    agentParts.forget(key);
    abandoned.delete(key);
  };
  const replacePrincipal = () => {
    principalGeneration = {};
    for (const key of documentOwners.keys())
      if (retired(key)) forgetDocument(key);
  };
  /** The one handler answering the helper's editor requests, or none. */
  let editorHandler: EditorRequestHandler | null = null;
  // The WebView can hot-reload against a dev binary that still uses named args.
  let usesNamedEditorResponses = false;
  /** Owned in-flight requests only; completed and cancelled tokens retain no state. */
  const editorWork = new Map<
    string,
    {
      documentId: string;
      libraryId: string | undefined;
      ownerKey: string;
      controller: AbortController;
    }
  >();
  /** Admission follows each helper-assigned agent, independently in every library. */
  const pendingEditorRequests = new Map<string, number>();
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
      | { result: LocalAgentEditorResult; json?: Uint8Array }
      | { error: LocalAgentEditorError },
    routing: { ownerId?: string; action?: string } = {},
    onPosted?: (ok: boolean) => void,
  ) => {
    const metadata = () => ({
      requestToken,
      ...(libraryId ? { libraryId } : {}),
      op,
      ...routing,
      answer: 'result' in answer ? 'result' : answer.error.code,
    });
    devTrace('design-agent.local-editor-response-posting', metadata);
    const command = 'local_agent_editor_response';
    const post = async () => {
      if (!usesNamedEditorResponses) {
        // Raw JSON avoids rebuilding a whole-document value on the app's main thread.
        const bytes =
          ('result' in answer ? answer.json : undefined) ??
          new TextEncoder().encode(
            JSON.stringify('result' in answer ? answer.result : answer.error),
          );
        try {
          await invoke(command, bytes, {
            headers: {
              'x-crystal-request-token': requestToken,
              'x-crystal-answer': 'result' in answer ? 'result' : 'error',
              ...(libraryId ? { 'x-crystal-library-id': libraryId } : {}),
            },
          });
          return;
        } catch (error) {
          // Tauri rejected the bytes before dispatch. Retrying an error from
          // inside the handler could otherwise post the same answer twice.
          const legacyError =
            `invalid args \`requestToken\` for command \`${command}\`: ` +
            `command ${command} expected a value for key requestToken but the IPC call used a bytes payload`;
          if (errorDetail(error) !== legacyError) throw error;
          usesNamedEditorResponses = true;
        }
      }
      await invoke(command, {
        requestToken,
        ...(libraryId ? { libraryId } : {}),
        result: 'result' in answer ? answer.result : null,
        error: 'error' in answer ? answer.error : null,
      });
    };
    void post()
      .then(() => {
        devTrace('design-agent.local-editor-response-posted', metadata);
        onPosted?.(true);
      })
      .catch((error: unknown) => {
        devTrace('design-agent.local-editor-response-failed', () => ({
          requestToken,
          op,
          ...routing,
          answer: 'result' in answer ? 'result' : answer.error.code,
          error: errorDetail(error).slice(0, MAX_TRACED_ERROR),
        }));
        onPosted?.(false);
      });
  };

  const serveEditorRequest = (
    requestToken: string,
    raw: unknown,
    libraryId: string | undefined,
    ownerId: string | undefined,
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
    const handler = retired(documentKey(parsed.data.documentId, libraryId))
      ? null
      : editorHandler;
    const op = parsed.data.op;
    const routing = {
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(parsed.data.op === 'hosted-document'
        ? { action: parsed.data.request.action }
        : {}),
    };
    const receivedAtMs = Date.now();
    const received = performance.now();
    let handlerAfterMs: number | undefined;
    let postAfterMs: number | undefined;
    let reported = false;
    let observing = true;
    const workStages = new Map<string, LocalAgentEditorWorkObservation>();
    let lastStartedStage: string | undefined;
    let stageObservationCount = 0;
    let stageObservationOverflow = 0;
    const elapsed = () => Math.max(0, Math.round(performance.now() - received));
    const ownerKey = JSON.stringify([libraryId ?? null, ownerId ?? null]);
    // One bounded failure/slow record; no successful-request history or raw payloads.
    const report = (
      phase: EditorDiagnosticPhase,
      failureKind?: EditorFailureKind,
    ) => {
      const summary = phase !== 'webview-received' && phase !== 'work-stage';
      if (summary && reported) return;
      if (summary) reported = true;
      try {
        void invoke('local_agent_editor_diagnostic', {
          diagnostic: {
            phase,
            ...(failureKind ? { failureKind } : {}),
            requestToken,
            documentId: parsed.data.documentId,
            ...(libraryId ? { libraryId } : {}),
            op,
            ...routing,
            receivedAtMs,
            observedAtMs: Date.now(),
            elapsedMs: elapsed(),
            ...(workStages.size
              ? { workStages: [...workStages.values()] }
              : {}),
            ...(stageObservationCount ? { stageObservationCount } : {}),
            ...(stageObservationCount === 32
              ? { stageObservationCapacity: 32 }
              : {}),
            ...(stageObservationOverflow ? { stageObservationOverflow } : {}),
            ...(handlerAfterMs === undefined ? {} : { handlerAfterMs }),
            ...(postAfterMs === undefined ? {} : { postAfterMs }),
            pendingRequests: editorWork.size,
            pendingForOwner: pendingEditorRequests.get(ownerKey) ?? 0,
          },
        }).catch(() => {});
      } catch {
        /* Diagnostics never hold or fail editor work. */
      }
    };
    report('webview-received');
    const observe: LocalAgentEditorWorkObserver = (event) => {
      if (
        !observing ||
        signal.aborted ||
        !WORK_STAGES.has(event.stage) ||
        !WORK_STATES.has(event.state)
      )
        return;
      const safe: LocalAgentEditorWorkObservation = {
        stage: event.stage,
        state: event.state,
        elapsedMs: boundedMetric(event.elapsedMs),
      };
      if (event.execution === 'sync' || event.execution === 'async')
        safe.execution = event.execution;
      for (const key of WORK_METRICS) {
        const value = event[key];
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
          safe[key] = boundedMetric(value);
      }
      workStages.set(event.stage, safe);
      if (event.state === 'started') {
        if (lastStartedStage === event.stage) return;
        lastStartedStage = event.stage;
        if (stageObservationCount < 32) {
          stageObservationCount += 1;
          report('work-stage');
        } else
          stageObservationOverflow = Math.min(
            1_000_000,
            stageObservationOverflow + 1,
          );
      } else lastStartedStage = undefined;
    };
    const answer = (result: Parameters<typeof answerEditorRequest>[3]) =>
      answerEditorRequest(
        requestToken,
        libraryId,
        op,
        result,
        routing,
        (ok) => {
          postAfterMs = elapsed();
          if (!ok) report('response-failed');
          else if (postAfterMs >= SLOW_EDITOR_RESPONSE_MS)
            report('slow-response');
        },
      );
    devTrace('design-agent.local-editor-request-received', () => ({
      requestToken,
      ...(libraryId ? { libraryId } : {}),
      op,
      ...routing,
      documentId: parsed.data.documentId,
    }));
    if (!handler)
      return answer({
        error: {
          code: 'unavailable',
          detail: 'the editor is not answering agent requests',
        },
      });
    if (editorWork.has(requestToken))
      return answer({
        error: {
          code: 'failed',
          detail: 'duplicate editor request token',
        },
      });
    if ((pendingEditorRequests.get(ownerKey) ?? 0) >= 8)
      return answer({
        error: {
          code: 'busy',
          detail: 'too many editor requests for this agent',
        },
      });
    const work = {
      documentId: documentKey(parsed.data.documentId, libraryId),
      libraryId,
      ownerKey,
      controller: new AbortController(),
    };
    editorWork.set(requestToken, work);
    pendingEditorRequests.set(
      ownerKey,
      (pendingEditorRequests.get(ownerKey) ?? 0) + 1,
    );
    const bounded = AbortSignal.any([signal, work.controller.signal]);
    const delivery =
      parsed.data.op === 'render' ? beginLookDelivery(parsed.data) : undefined;
    const clean = () => {
      delivery?.close();
      observing = false;
      if (editorWork.get(requestToken) === work) {
        if (bounded.aborted) {
          report('handler-aborted');
          devTrace('design-agent.local-editor-request-aborted', () => ({
            requestToken,
            ...(libraryId ? { libraryId } : {}),
            op,
            documentId: parsed.data.documentId,
          }));
        }
        editorWork.delete(requestToken);
        const remaining = pendingEditorRequests.get(work.ownerKey)! - 1;
        if (remaining === 0) pendingEditorRequests.delete(work.ownerKey);
        else pendingEditorRequests.set(work.ownerKey, remaining);
      }
    };
    bounded.addEventListener('abort', clean, { once: true });
    void (async () => {
      try {
        bounded.throwIfAborted();
        const result = await handler(parsed.data, bounded, observe);
        handlerAfterMs = elapsed();
        if (bounded.aborted) return;
        // The helper refuses a malformed answer whole: say so here instead.
        const json = delivery?.bytesFor(result);
        const valid =
          result.op === parsed.data.op &&
          (json !== undefined ||
            LocalAgentEditorResultSchema.safeParse(result).success);
        if (!valid) report('handler-failed', 'invalid-result');
        else if (result.op === 'render' && !result.ok)
          report('handler-failed', result.reason);
        answer(
          valid
            ? { result, json }
            : { error: { code: 'failed', detail: 'invalid editor result' } },
        );
      } catch (error) {
        if (bounded.aborted) return;
        handlerAfterMs = elapsed();
        report('handler-failed', 'handler-exception');
        answer({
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
      devTrace('design-agent.local-editor-subscription-ended', () => ({
        receivedFrames: expected,
        pendingRequests: editorWork.size,
      }));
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
          expected++;
          if (retired(key)) return;
          const bytes = base64ToBytes(stringField(payload, 'update'));
          seen.add(key);
          const part = payload.part as LocalAgentUpdatePart | undefined;
          const update = part ? agentParts.accept(key, part, bytes) : bytes;
          if (part?.index === 0 && !update)
            for (const onPart of firstParts) onPart(documentId, libraryId);
          if (payload.commit !== undefined && !update)
            throw new Error('LOCAL_AGENT_UPDATE_COMMIT_BEFORE_LAST_PART');
          if (update) {
            const commit = LocalAgentDocumentCommitSchema.optional().parse(
              payload.commit,
            );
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
          if (retired(key)) return;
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
            typeof payload.ownerId === 'string' ? payload.ownerId : undefined,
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
      Payload | undefined;
    if (reply?.kind === answer) return reply;
    throw agentError(
      reply?.kind === 'error' && typeof reply.code === 'string'
        ? reply.code
        : 'INVALID_RESPONSE',
    );
  }

  const session: Pick<LocalAgentHost, 'bindPrincipal' | 'fetch'> = {
    async bindPrincipal(principalId) {
      await invoke('local_ai_bind_principal', { principalId });
      if (principalId === null) {
        replacePrincipal();
        // Unbound: the helper ended the session, its replicas and the subscription. Every
        // document is owed a resync once a principal is bound again.
        boundPrincipal = null;
        subscription = null;
        retireSubscriptionRequests();
        for (const documentId of seen) owed.add(documentId);
        return;
      }
      if (principalId === boundPrincipal) {
        retryAbandoned();
        // The helper kept the session; only a subscription that ended needs opening.
        if (listeners.size > 0 && subscription === null) subscribe();
        return;
      }
      replacePrincipal();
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
      retryAbandoned();
      const method = request.method.toUpperCase();
      if (!RPC_METHODS.has(method))
        throw new TypeError(`Unsupported method ${request.method}`);
      const headers: Record<string, string> = {};
      let count = 0;
      request.headers.forEach((value, key) => {
        if (count++ < MAX_HEADERS) headers[key] = value;
      });
      const bytes =
        method === 'GET' ? null : new Uint8Array(await request.arrayBuffer());
      signal.throwIfAborted();
      const body = bytes
        ? encodePayload(bytes, LOCAL_AGENT_LIMITS.documentBytes)
        : '';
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
  };

  const replica = (preparation?: AbortSignal): LocalAgentReplica => ({
    async openDocument(documentId, snapshot, libraryId, options) {
      const key = documentKey(documentId, libraryId);
      const principal = principalGeneration;
      const closing = retryAbandoned(key);
      if (closing) await closing;
      if (principal !== principalGeneration) throw agentError('UNAUTHORIZED');
      preparation?.throwIfAborted();
      cancelEditorDocument(key);
      documentOwners.set(key, { principal, preparation });
      seen.add(key);
      owed.delete(key);
      const reply = await documentFrame({
        kind: 'document-open',
        documentId,
        ...(libraryId ? { libraryId } : {}),
        snapshot: encodePayload(snapshot, LOCAL_AGENT_LIMITS.documentBytes),
        ...(options?.hosted ? { hosted: true } : {}),
      });
      preparation?.throwIfAborted();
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
      retryAbandoned();
      const parts = localAgentUpdateParts(update);
      const id = parts.length > 1 ? crypto.randomUUID() : undefined;
      // In order, one at a time: the helper reassembles parts of one id in sequence.
      for (const [index, part] of parts.entries()) {
        preparation?.throwIfAborted();
        await documentFrame({
          kind: 'document-update',
          documentId,
          ...(libraryId ? { libraryId } : {}),
          update: bytesToBase64(part),
          ...(id ? { part: { id, index, count: parts.length } } : {}),
        });
      }
    },

    async syncDocument(documentId, stateVector, libraryId) {
      const key = documentKey(documentId, libraryId);
      const principal = principalGeneration;
      const closing = retryAbandoned(key);
      if (closing) await closing;
      if (principal !== principalGeneration) throw agentError('UNAUTHORIZED');
      preparation?.throwIfAborted();
      documentOwners.set(key, { principal, preparation });
      seen.add(key);
      owed.delete(key);
      const reply = await documentFrame(
        {
          kind: 'document-sync',
          documentId,
          ...(libraryId ? { libraryId } : {}),
          stateVector: encodePayload(
            stateVector,
            LOCAL_AGENT_LIMITS.stateVectorBytes,
          ),
        },
        'document-sync-result',
      );
      preparation?.throwIfAborted();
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
      const retrying = retryAbandoned(key);
      if (retrying) return retrying;
      const owner = documentOwners.get(key);
      const principal = principalGeneration;
      if (preparation?.aborted) {
        if (owner?.preparation !== preparation) return;
        if (owner.principal !== principal) return forgetDocument(key);
      }
      cancelEditorDocument(key);
      const forget = () => {
        if (
          principal !== principalGeneration ||
          documentOwners.get(key) !== owner
        )
          return;
        forgetDocument(key);
      };
      const close = () =>
        documentFrame({
          kind: 'document-close',
          documentId,
          ...(libraryId ? { libraryId } : {}),
        });
      if (preparation?.aborted) {
        let pending: Promise<void> | undefined;
        const retry = () => {
          if (!pending) {
            pending = close()
              .then(forget)
              .finally(() => {
                pending = undefined;
              });
            // Another file can trigger cleanup without waiting for it.
            void pending.catch(() => {});
          }
          return pending;
        };
        abandoned.set(key, retry);
        return retry();
      }
      // Accepted multipart publication precedes the ACK. Preserve its prefix
      // and resync ownership until that delivery has drained.
      try {
        await close();
      } finally {
        forget();
      }
    },
  });

  return {
    ...session,
    ...replica(),
    prepareReplica: replica,
    subscribeAgentUpdates(listener, onFirstPart) {
      listeners.add(listener);
      if (onFirstPart) firstParts.add(onFirstPart);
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
        if (onFirstPart) firstParts.delete(onFirstPart);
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
