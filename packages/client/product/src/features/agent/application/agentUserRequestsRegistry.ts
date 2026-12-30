import type {
  AgentUserAnswer,
  AgentUserRequestStreamItem,
  PendingAgentUserRequest,
} from '@repo/api-contracts';

export const EMPTY_AGENT_USER_REQUESTS: readonly PendingAgentUserRequest[] = [];

export interface AgentUserRequestsSource {
  /** The helper owns one request hub per local library. */
  readonly scope: string;
  open(
    sessions: readonly string[],
    signal: AbortSignal,
  ):
    | AsyncIterable<AgentUserRequestStreamItem>
    | Promise<AsyncIterable<AgentUserRequestStreamItem>>;
  answer(
    requestId: string,
    answer: AgentUserAnswer,
    signal: AbortSignal,
    attachmentIds?: readonly string[],
  ): Promise<'answered' | 'gone'>;
}

/** The helper is on this device: it is back at once or it is restarting. The last wait repeats. */
const RECONNECT_DELAYS_MS: readonly number[] = [1_000, 2_000, 5_000, 30_000];

type Watch = Readonly<{
  source: AgentUserRequestsSource;
  listener(): void;
}>;

type RequestStream = Readonly<{
  controller: AbortController;
  sessions: ReadonlySet<string>;
  source: AgentUserRequestsSource;
  settled: Set<string>;
}>;

interface WatchedScope {
  readonly watches: Map<string, Set<Watch>>;
  stream?: RequestStream;
  /** Opens the stream again after it was lost under its watches. */
  retry?: ReturnType<typeof setTimeout>;
  failures: number;
  reconcileQueued: boolean;
  watchRequested: boolean;
}

/**
 * The local hub's current pending requests, owned by the agent session service. A stream lost
 * while somebody watches is opened again; until it answers, the requests known last still stand.
 */
export function createAgentUserRequestsRegistry({
  reconnectDelaysMs = RECONNECT_DELAYS_MS,
}: { readonly reconnectDelaysMs?: readonly number[] } = {}) {
  const scopes = new Map<string, WatchedScope>();
  const pending = new Map<string, readonly PendingAgentUserRequest[]>();
  const lifetime = new AbortController();

  function publish(
    scope: WatchedScope,
    sessionId: string,
    requests: readonly PendingAgentUserRequest[],
  ) {
    if (!scope.watches.has(sessionId)) return;
    const previous = pending.get(sessionId) ?? EMPTY_AGENT_USER_REQUESTS;
    if (
      previous.length === requests.length &&
      previous.every((request, index) => request === requests[index])
    )
      return;
    if (requests.length) pending.set(sessionId, requests);
    else pending.delete(sessionId);
    scope.watches.get(sessionId)?.forEach(({ listener }) => listener());
  }

  function remove(scope: WatchedScope, requestId: string) {
    for (const sessionId of scope.watches.keys()) {
      const requests = pending.get(sessionId);
      if (requests?.some((request) => request.requestId === requestId))
        publish(
          scope,
          sessionId,
          requests.filter((request) => request.requestId !== requestId),
        );
    }
  }

  async function follow(
    key: string,
    scope: WatchedScope,
    stream: RequestStream,
  ) {
    const { controller, sessions, source, settled } = stream;
    let answered = false;
    try {
      const events = await source.open([...sessions], controller.signal);
      for await (const event of events) {
        if (scope.stream !== stream) return;
        answered = true;
        scope.failures = 0;
        if (event.kind === 'pending') {
          for (const sessionId of sessions)
            publish(
              scope,
              sessionId,
              event.requests.filter(
                (request) =>
                  request.sessionId === sessionId &&
                  !settled.has(request.requestId),
              ),
            );
        } else if (event.kind === 'opened') {
          const { request } = event;
          if (
            !sessions.has(request.sessionId) ||
            settled.has(request.requestId)
          )
            continue;
          const previous =
            pending.get(request.sessionId) ?? EMPTY_AGENT_USER_REQUESTS;
          publish(scope, request.sessionId, [
            ...previous.filter(
              ({ requestId }) => requestId !== request.requestId,
            ),
            request,
          ]);
        } else {
          remove(scope, event.requestId);
          settled.delete(event.requestId);
        }
      }
    } catch {
      // Opened again below, while it is watched.
    } finally {
      if (scope.stream === stream) {
        scope.stream = undefined;
        // No answer at all: the helper, and whatever it was asking, is gone.
        if (!answered)
          for (const sessionId of sessions)
            publish(scope, sessionId, EMPTY_AGENT_USER_REQUESTS);
        const delay =
          reconnectDelaysMs[
            Math.min(scope.failures, reconnectDelaysMs.length - 1)
          ];
        scope.failures += 1;
        scope.retry = setTimeout(() => {
          scope.retry = undefined;
          reconcile(key, scope, true);
        }, delay);
      }
    }
  }

  function stop(scope: WatchedScope) {
    const stream = scope.stream;
    scope.stream = undefined;
    clearTimeout(scope.retry);
    scope.retry = undefined;
    stream?.controller.abort();
  }

  function reconcile(key: string, scope: WatchedScope, requested: boolean) {
    scope.watchRequested ||= requested;
    if (scope.reconcileQueued) return;
    scope.reconcileQueued = true;
    queueMicrotask(() => {
      scope.reconcileQueued = false;
      const watchRequested = scope.watchRequested;
      scope.watchRequested = false;
      if (lifetime.signal.aborted || scopes.get(key) !== scope) return;
      const sessions = new Set(scope.watches.keys());
      if (sessions.size === 0) {
        stop(scope);
        scopes.delete(key);
        return;
      }
      const stream = scope.stream;
      if (
        stream &&
        stream.sessions.size === sessions.size &&
        [...sessions].every((sessionId) => stream.sessions.has(sessionId)) &&
        [...scope.watches.values()].some((watches) =>
          [...watches].some(({ source }) => source === stream.source),
        )
      )
        return;
      if (!stream && !watchRequested) return;
      stop(scope);
      const source = scope.watches.values().next().value!.values().next().value!
        .source;
      const next = {
        controller: new AbortController(),
        sessions,
        source,
        settled: new Set<string>(),
      };
      scope.stream = next;
      void follow(key, scope, next);
    });
  }

  function clear() {
    const previous = [...scopes.values()];
    scopes.clear();
    for (const scope of previous) {
      stop(scope);
      for (const sessionId of scope.watches.keys())
        publish(scope, sessionId, EMPTY_AGENT_USER_REQUESTS);
      scope.watches.clear();
    }
  }

  return {
    subscribe(
      sessionId: string,
      source: AgentUserRequestsSource,
      listener: () => void,
    ) {
      if (lifetime.signal.aborted) return () => {};
      const scope = scopes.get(source.scope) ?? {
        watches: new Map<string, Set<Watch>>(),
        failures: 0,
        reconcileQueued: false,
        watchRequested: false,
      };
      scopes.set(source.scope, scope);
      const watches = scope.watches.get(sessionId) ?? new Set<Watch>();
      scope.watches.set(sessionId, watches);
      const watch = { source, listener };
      watches.add(watch);
      reconcile(source.scope, scope, true);
      return () => {
        if (!watches.delete(watch)) return;
        if (watches.size === 0) {
          scope.watches.delete(sessionId);
          pending.delete(sessionId);
        }
        reconcile(source.scope, scope, false);
      };
    },
    getSnapshot(sessionId: string): readonly PendingAgentUserRequest[] {
      return pending.get(sessionId) ?? EMPTY_AGENT_USER_REQUESTS;
    },
    async answer(
      requestId: string,
      answer: AgentUserAnswer,
      attachmentIds?: readonly string[],
    ) {
      for (const scope of scopes.values()) {
        for (const [sessionId, watches] of scope.watches) {
          if (
            !pending
              .get(sessionId)
              ?.some((request) => request.requestId === requestId)
          )
            continue;
          const { source } = watches.values().next().value!;
          const result = attachmentIds?.length
            ? await source.answer(
                requestId,
                answer,
                lifetime.signal,
                attachmentIds,
              )
            : await source.answer(requestId, answer, lifetime.signal);
          // An in-flight replacement stream may have snapshotted the unanswered request.
          if (
            scope.stream &&
            pending
              .get(sessionId)
              ?.some((request) => request.requestId === requestId)
          )
            scope.stream.settled.add(requestId);
          remove(scope, requestId);
          return result;
        }
      }
      return 'gone' as const;
    },
    clear,
    dispose() {
      lifetime.abort();
      clear();
    },
  };
}
