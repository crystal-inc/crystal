import type {
  LocalAgentEditorRequest,
  LocalAgentEditorResult,
  LocalAgentImageSearchResult,
} from '@repo/api-contracts/local-ai/helper';
import type { LocalAgentHost, LocalAgentReplica } from '@/platform';
import type { HelperPrincipalLease } from './helperPrincipalLease';
import { localAgentProcedure } from './localAgentClient';

/**
 * Agent procedures that change nothing, so a request the helper refused before serving can
 * be sent again. Anything else (a message, a cancel) is never replayed: a helper
 * that died mid-request may already have acted on it.
 */
const REPLAYABLE_PROCEDURES: ReadonlySet<string> = new Set([
  'listModels',
  'listSessions',
  'events',
  'eventsMany',
  'readAttachment',
  'readLookImage',
]);

/** The helper answered before serving: it had no principal (a respawned process) or is busy. */
const refusedUnserved = (error: unknown): boolean => {
  const code =
    typeof error === 'object' && error !== null
      ? (error as { code?: unknown }).code
      : undefined;
  return code === 'UNAVAILABLE' || code === 'UNAUTHORIZED';
};

/**
 * The on-device agent host as one account uses it: every helper request first makes sure the
 * helper's principal is this account (holding the host-scoped lease while in use), and a
 * request refused unserved, the helper restarted and lost its binding, invalidates what
 * the lease believes, binds again and is replayed once when replaying is safe. `release`
 * gives the principal back to the lease.
 */
export function createLeasedLocalAgentHost(input: {
  host: LocalAgentHost;
  lease: HelperPrincipalLease;
  principalId: string;
  assertActive(): void;
  documentSignal?(request: LocalAgentEditorRequest): AbortSignal;
  browser?(
    request: Extract<LocalAgentEditorRequest, { op: 'browser' }>,
    signal: AbortSignal,
  ): Promise<LocalAgentEditorResult>;
  imageSearch?(
    request: Extract<LocalAgentEditorRequest, { op: 'image-search' }>,
    signal: AbortSignal,
  ): Promise<LocalAgentImageSearchResult>;
  projectPreview?(
    request: Extract<LocalAgentEditorRequest, { op: 'project-preview' }>,
    signal: AbortSignal,
  ): Promise<LocalAgentEditorResult>;
}): { host: LocalAgentHost; release(): Promise<void> } {
  const { host, lease, principalId } = input;
  let used = false;
  let releasePrincipal: (() => Promise<void>) | undefined;
  const bind = async () => {
    input.assertActive();
    releasePrincipal ??= lease.hold(principalId);
    // Rebinds whenever the helper was unbound or bound elsewhere since.
    await lease.bindAgent(principalId);
    input.assertActive();
  };
  const run = async <T>(
    operation: () => Promise<T>,
    replayable: boolean,
    preparation?: AbortSignal,
  ): Promise<T> => {
    if (!preparation) used = true;
    preparation?.throwIfAborted();
    // A replay closure can hold a whole snapshot. Drop it on retirement
    // while leaving the already sent operation ahead of its ordered close.
    const discard = () => {
      operation = () => Promise.reject(preparation!.reason);
    };
    preparation?.addEventListener('abort', discard, { once: true });
    try {
      await bind();
      preparation?.throwIfAborted();
      try {
        return await operation();
      } catch (error) {
        preparation?.throwIfAborted();
        if (!refusedUnserved(error)) throw error;
        lease.invalidateAgent(principalId);
        await bind();
        preparation?.throwIfAborted();
        if (!replayable) throw error;
        return operation();
      }
    } finally {
      preparation?.removeEventListener('abort', discard);
    }
  };
  // A rebind is safe only while this editor still wants its replica.
  const replica = (preparation?: AbortSignal): LocalAgentReplica => {
    const transport =
      preparation && host.prepareReplica
        ? host.prepareReplica(preparation)
        : host;
    return {
      openDocument: (id, snapshot, library, options) =>
        run(
          () =>
            options
              ? transport.openDocument(id, snapshot, library, options)
              : transport.openDocument(id, snapshot, library),
          true,
          preparation,
        ),
      pushEditorUpdate: (id, update, library) =>
        run(
          () => transport.pushEditorUpdate(id, update, library),
          true,
          preparation,
        ),
      syncDocument: (id, vector, library) =>
        run(
          () => transport.syncDocument(id, vector, library),
          true,
          preparation,
        ),
      closeDocument: (id, library) => {
        if (!preparation?.aborted) used = true;
        return transport.closeDocument(id, library);
      },
    };
  };
  return {
    host: {
      bindPrincipal: (principal) => host.bindPrincipal(principal),
      async fetch(request) {
        const replayable = REPLAYABLE_PROCEDURES.has(
          localAgentProcedure(request),
        );
        // A body can be read once: keep a copy for the replay.
        const spare = replayable ? request.clone() : undefined;
        let first = true;
        return run(() => {
          const next = first ? request : spare!;
          first = false;
          return host.fetch(next);
        }, replayable);
      },
      ...replica(),
      prepareReplica: replica,
      subscribeAgentUpdates: (listener, onFirstPart) =>
        host.subscribeAgentUpdates(listener, onFirstPart),
      handleEditorRequests: (handler) =>
        host.handleEditorRequests(async (request, signal, observe) => {
          input.assertActive();
          if (input.documentSignal)
            signal = AbortSignal.any([signal, input.documentSignal(request)]);
          signal.throwIfAborted();
          if (request.op === 'image-search' && input.imageSearch)
            return input.imageSearch(request, signal);
          if (request.op === 'browser' && input.browser)
            return input.browser(request, signal);
          if (request.op === 'project-preview' && input.projectPreview)
            return input.projectPreview(request, signal);
          return handler(request, signal, observe);
        }),
    },
    async release() {
      const release = releasePrincipal;
      releasePrincipal = undefined;
      // Release immediately. The principal lease still orders unbind before
      // any new account binds, even if a speculative bind has not answered.
      const retired = release?.().catch(() => undefined);
      if (used) await retired;
    },
  };
}
