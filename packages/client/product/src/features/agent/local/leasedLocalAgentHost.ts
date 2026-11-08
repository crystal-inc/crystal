import { captureActivityAuthority, verifyActivityAuthority } from '@/features/analytics-privacy/analyticsPrivacy';
import type {
  LocalAgentEditorRequest,
  LocalAgentEditorResult,
  LocalAgentImageSearchResult,
} from '@repo/api-contracts/local-ai/helper';
import type { LocalAgentHost } from '@/platform';
import type { HelperPrincipalLease } from './helperPrincipalLease';
import { localAgentProcedure } from './localAgentClient';

/**
 * Agent procedures that change nothing, so a request the helper refused before serving can
 * be sent again. Anything else (a message, a cancel, an undo) is never replayed: a helper
 * that died mid-request may already have acted on it.
 */
const REPLAYABLE_PROCEDURES: ReadonlySet<string> = new Set([
  'listModels',
  'listSessions',
  'events',
  'eventsMany',
  'readAttachment',
  'readLookImage',
  'listUndoableTurns',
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
 * request refused unserved — the helper restarted and lost its binding — invalidates what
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
  ): Promise<T> => {
    await bind();
    try {
      return await operation();
    } catch (error) {
      if (!refusedUnserved(error)) throw error;
      lease.invalidateAgent(principalId);
      await bind();
      if (!replayable) throw error;
      return operation();
    }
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
      // Replica operations are idempotent (Yjs updates and state vectors), so all replay.
      openDocument: (documentId, snapshot, libraryId, options) =>
        run(() => options ? host.openDocument(documentId, snapshot, libraryId, options) : host.openDocument(documentId, snapshot, libraryId), true),
      pushEditorUpdate: (documentId, update, libraryId) =>
        run(() => host.pushEditorUpdate(documentId, update, libraryId), true),
      syncDocument: (documentId, stateVector, libraryId) =>
        run(() => host.syncDocument(documentId, stateVector, libraryId), true),
      closeDocument: (documentId, libraryId) =>
        host.closeDocument(documentId, libraryId),
      subscribeAgentUpdates: (listener) => host.subscribeAgentUpdates(listener),
      handleEditorRequests: (handler) =>
        host.handleEditorRequests(async (request, signal) => {
          input.assertActive();
          if (input.documentSignal)
            signal = AbortSignal.any([signal, input.documentSignal(request)]);
          signal.throwIfAborted();
          if (request.op === 'activity-authority') {
            const matches = () => {
              const authority = captureActivityAuthority();
              return authority !== null && authority.accountId === principalId && request.accountId === principalId && authority.consent.deviceId === request.consent.deviceId && authority.consent.accountGeneration === request.consent.accountGeneration && authority.consent.deviceGeneration === request.consent.deviceGeneration;
            };
            if (!matches()) return { op: 'activity-authority', allowed: false };
            // Local persistence also checks fresh server authority: offline or a withdrawal
            // from another device denies metadata while the design turn keeps running.
            const verified = await verifyActivityAuthority(request.consent);
            input.assertActive();
            signal.throwIfAborted();
            return { op: 'activity-authority', allowed: verified && matches() };
          }
          if (request.op === 'image-search' && input.imageSearch)
            return input.imageSearch(request, signal);
          if (request.op === 'browser' && input.browser)
            return input.browser(request, signal);
          if (request.op === 'project-preview' && input.projectPreview)
            return input.projectPreview(request, signal);
          return handler(request, signal);
        }),
    },
    async release() {
      const release = releasePrincipal;
      releasePrincipal = undefined;
      await release?.().catch(() => undefined);
    },
  };
}
