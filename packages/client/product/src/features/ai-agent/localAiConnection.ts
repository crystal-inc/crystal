import { devTrace } from '@repo/shared';
import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { LocalAiHost } from '@/platform';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import {
  LocalAiAssignmentSchema,
  LocalAiDeviceFrameSchema,
} from '@repo/api-contracts';

type ConnectionBinding = { deviceId: string; connectionId: string };

export interface LocalAiConnection {
  start(): Promise<ConnectionBinding>;
  dispose(): Promise<void>;
  current(): ConnectionBinding | null;
}

const STREAM_END: IteratorResult<unknown> = { done: true, value: undefined };

/**
 * The end of a connection's stream, reached when its request aborts. Aborting
 * the request is not enough on its own: WebKit leaves a read on an aborted
 * streaming response pending, so a connection that waited for the transport
 * to end its stream could never finish disposing.
 */
function streamEnd(
  iterator: AsyncIterator<unknown>,
  signal: AbortSignal,
): Promise<IteratorResult<unknown>> {
  return new Promise((resolve) => {
    const stop = () => {
      void iterator.return?.().catch(() => undefined);
      resolve(STREAM_END);
    };
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/** Owns one authenticated device connection and its publication receipts. */
export function createLocalAiConnection({
  host,
  session,
  api,
  onDisconnected,
  principals,
}: {
  host: LocalAiHost;
  session: BrowserAuthSession;
  api: ApiClient;
  onDisconnected?: () => void;
  /** Shared with the on-device agent: the helper stays bound while it holds the principal. */
  principals?: HelperPrincipalLease;
}): LocalAiConnection {
  let disposed = false;
  let boundUser: string | null = null;
  let releasePrincipal: (() => Promise<void>) | undefined;
  /** Retire this connection's principal; with a lease, only once no other holder remains. */
  const unbind = async (): Promise<void> => {
    const release = releasePrincipal;
    releasePrincipal = undefined;
    if (release) await release();
    else if (!principals || principals.idle()) await host.bindPrincipal(null);
  };
  let active: ConnectionBinding | null = null;
  let opening: Promise<ConnectionBinding> | null = null;
  let controller: AbortController | null = null;
  let processing: Promise<void> | null = null;
  const owned = new Map<string, Promise<void>>();

  const samePrincipal = (userId: string, sessionId: string): boolean => {
    const snapshot = session.getSnapshot();
    return (
      snapshot.status === 'authenticated' &&
      snapshot.principal.userId === userId &&
      snapshot.principal.sessionId === sessionId
    );
  };

  async function executeAssignment(
    raw: unknown,
    userId: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const assignment = LocalAiAssignmentSchema.parse(raw);
    const binding = active;
    if (
      !binding ||
      !samePrincipal(userId, sessionId) ||
      assignment.principalId !== userId ||
      assignment.deviceId !== binding.deviceId ||
      assignment.fence.connectionId !== binding.connectionId
    )
      throw new Error('LOCAL_AI_STALE_ASSIGNMENT');
    const key = JSON.stringify(assignment.fence);
    if (owned.has(key)) return;
    const work = (async () => {
      try {
        if (!assignment.settlementOnly) {
          const claimed = await api.localAi.claim(assignment.fence);
          if (claimed.stage === 'terminal') return;
          await api.localAi.started(assignment.fence);
        }
        for await (const publication of host.execute(assignment, signal)) {
          if (!samePrincipal(userId, sessionId) || active !== binding)
            throw new Error('LOCAL_AI_STALE_CONNECTION');
          const receipt = await api.localAi.publish(publication, { signal });
          if (receipt.lastSequence !== publication.sequence)
            throw new Error('LOCAL_AI_BAD_RECEIPT');
          await host.acknowledge(publication.fence, publication.sequence);
        }
      } catch (error) {
        if (!signal.aborted) {
          const diagnostic = {
            assignmentId: assignment.fence.assignmentId,
            command: assignment.command.kind,
            code: error instanceof Error && /^LOCAL_AI_[A-Z0-9_]{1,96}$/.test(error.message)
              ? error.message : 'LOCAL_AI_EXECUTION_FAILED',
          };
          devTrace('design-agent.local-assignment-failed', () => diagnostic);
          console.error('Local AI assignment failed', diagnostic);
        }
        throw error;
      }
    })().finally(() => owned.delete(key));
    owned.set(key, work);
    await work;
  }

  return {
    current: () => active,
    start() {
      if (disposed)
        return Promise.reject(new Error('LOCAL_AI_CONNECTION_DISPOSED'));
      if (active) return Promise.resolve(active);
      if (opening) return opening;
      const next = (async () => {
        try {
          const snapshot = session.getSnapshot();
          if (snapshot.status !== 'authenticated')
            throw new Error('LOCAL_AI_LOGIN_REQUIRED');
          const { userId, sessionId } = snapshot.principal;
          if (boundUser !== userId) {
            releasePrincipal ??= principals?.hold(userId);
            await host.bindPrincipal(userId);
            principals?.noteBound(userId);
            boundUser = userId;
          }
          if (disposed || !samePrincipal(userId, sessionId))
            throw new Error('LOCAL_AI_SESSION_CHANGED');
          const deviceId = await host.deviceId();
          const publicKey = await host.publicKey();
          const discovery = { models: [], diagnostics: [] };
          const challenge = await api.localAi.deviceChallenge({
            deviceId,
            publicKey,
          });
          const signature = await host.signDeviceChallenge(challenge.bytes);
          if (disposed || !samePrincipal(userId, sessionId))
            throw new Error('LOCAL_AI_SESSION_CHANGED');
          const abort = new AbortController();
          controller = abort;
          const stream = await api.localAi.connect(
            {
              version: 1,
              deviceId,
              publicKey,
              challengeId: challenge.challengeId,
              signature,
              discovery,
              lastAcknowledgedCursor: 0,
            },
            { signal: abort.signal },
          );
          const iterator = stream[Symbol.asyncIterator]();
          const ended = streamEnd(iterator, abort.signal);
          const nextFrame = () => Promise.race([iterator.next(), ended]);
          const first = await nextFrame();
          const connected = first.done
            ? null
            : LocalAiDeviceFrameSchema.parse(first.value);
          if (
            !connected ||
            connected.kind !== 'connected' ||
            disposed ||
            !samePrincipal(userId, sessionId)
          )
            throw new Error('LOCAL_AI_CONNECT_FAILED');
          const binding = { deviceId, connectionId: connected.connectionId };
          active = binding;
          processing = (async () => {
            try {
              while (!abort.signal.aborted) {
                const next = await nextFrame();
                if (next.done) break;
                const frame = LocalAiDeviceFrameSchema.parse(next.value);
                if (frame.kind === 'assignment') {
                  void executeAssignment(
                    frame.assignment,
                    userId,
                    sessionId,
                    abort.signal,
                  ).catch(() => undefined);
                }
              }
            } finally {
              if (controller === abort) controller = null;
              const wasActive = active === binding;
              if (wasActive) active = null;
              abort.abort();
              if (wasActive && !disposed && samePrincipal(userId, sessionId)) onDisconnected?.();
              await Promise.allSettled(owned.values());
            }
          })();
          void processing.catch(() => undefined);
          return binding;
        } catch (error) {
          controller?.abort();
          controller = null;
          active = null;
          await unbind().catch(() => undefined);
          boundUser = null;
          throw error;
        }
      })();
      const finalized = next.finally(() => {
        if (opening === finalized) opening = null;
      });
      opening = finalized;
      return opening;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      controller?.abort();
      active = null;
      await unbind().catch(() => undefined);
      await Promise.allSettled(
        [opening, processing, ...owned.values()].filter(
          (value) => value !== null,
        ),
      );
      // A bind already in flight may finish after the first retirement.
      await unbind().catch(() => undefined);
      boundUser = null;
    },
  };
}
