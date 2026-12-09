import { devTrace, nextUntilAborted, traceAgentTransport } from '@repo/shared';
import { ORPCError } from '@orpc/client';
import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { LocalAiHost } from '@/platform';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import {
  readLocalAiCapabilities,
  LocalAiAssignmentSchema,
  LocalAiDeviceFrameSchema,
  type LocalAiAssignment,
  type LocalAiConnectInput,
} from '@repo/api-contracts';

type ConnectionBinding = { deviceId: string; connectionId: string };

export interface LocalAiConnection {
  start(): Promise<ConnectionBinding>;
  dispose(): Promise<void>;
  current(): ConnectionBinding | null;
}

/** Owns one authenticated device connection and its publication receipts. */
export function createLocalAiConnection({
  host,
  session,
  api,
  onDisconnected,
  beforeAssignment,
  principals,
}: {
  host: LocalAiHost;
  session: BrowserAuthSession;
  api: ApiClient;
  onDisconnected?: () => void;
  beforeAssignment?(assignment: LocalAiAssignment): boolean;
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
    // Stop applies only to this host turn. Settlement replays committed receipts.
    const mayExecute = () =>
      assignment.settlementOnly || beforeAssignment?.(assignment) !== false;
    if (!mayExecute()) return;
    const key = JSON.stringify(assignment.fence);
    // Settlement can arrive as soon as a failed execution is retired remotely.
    // Wait for its local reader to release ownership; never drop that receipt drain.
    while (owned.has(key)) {
      if (!assignment.settlementOnly) return;
      await owned.get(key)!.catch(() => undefined);
      signal.throwIfAborted();
      if (!samePrincipal(userId, sessionId) || active !== binding) return;
    }
    const trace = {
      assignmentId: assignment.fence.assignmentId,
      operationId:
        assignment.command.kind === 'session.run-turn'
          ? assignment.command.turn.requestId
          : undefined,
    };
    traceAgentTransport('webview.assignment-received', trace);
    const work = (async () => {
      try {
        if (!assignment.settlementOnly) {
          traceAgentTransport('webview.claim-start', trace);
          const claimed = await api.localAi.claim(assignment.fence);
          traceAgentTransport('webview.claim-end', trace);
          if (claimed.stage === 'terminal' || !mayExecute()) return;
          await api.localAi.started(assignment.fence);
          traceAgentTransport('webview.started-end', trace);
        }
        if (!mayExecute()) return;
        for await (const publication of host.execute(assignment, signal)) {
          if (!samePrincipal(userId, sessionId) || active !== binding)
            throw new Error('LOCAL_AI_STALE_CONNECTION');
          const publicationTrace = { ...trace, sequence: publication.sequence };
          traceAgentTransport('webview.publish-start', publicationTrace);
          const receipt = await api.localAi.publish(publication, { signal });
          traceAgentTransport('webview.publish-end', publicationTrace);
          if (receipt.lastSequence !== publication.sequence)
            throw new Error('LOCAL_AI_BAD_RECEIPT');
          traceAgentTransport('webview.ack-start', publicationTrace);
          await host.acknowledge(publication.fence, publication.sequence);
          traceAgentTransport('webview.ack-end', publicationTrace);
        }
      } catch (error) {
        traceAgentTransport('webview.assignment-failed', trace);
        if (!signal.aborted) {
          const diagnostic = {
            assignmentId: assignment.fence.assignmentId,
            command: assignment.command.kind,
            code:
              error instanceof Error &&
              /^LOCAL_AI_[A-Z0-9_]{1,96}$/.test(error.message)
                ? error.message
                : 'LOCAL_AI_EXECUTION_FAILED',
          };
          devTrace('design-agent.local-assignment-failed', () => diagnostic);
          console.error('Local AI assignment failed', diagnostic);
          if (samePrincipal(userId, sessionId) && active === binding) {
            try {
              await api.localAi.executionFailed(assignment.fence, {
                signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
              });
            } catch {
              // A broken reporting channel must reconnect instead of leaving
              // an apparently healthy device with an orphaned started assignment.
              if (!signal.aborted && active === binding) controller?.abort();
            }
          }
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
          const input: LocalAiConnectInput = {
            version: 1,
            deviceId,
            publicKey,
            challengeId: challenge.challengeId,
            signature,
            discovery,
            lastAcknowledgedCursor: 0,
          };
          const open = async (request: LocalAiConnectInput) => {
            const stream = await api.localAi.connect(request, {
              signal: abort.signal,
            });
            const iterator = stream[Symbol.asyncIterator]();
            const nextFrame = () => nextUntilAborted(iterator, abort.signal);
            return { first: await nextFrame(), nextFrame };
          };
          const capabilities = readLocalAiCapabilities(challenge.bytes);
          const { first, nextFrame } = Object.keys(capabilities).length
            ? await open({ ...input, ...capabilities }).catch((error) => {
                // A rolling deployment can route connect to a server with the released input schema.
                if (error instanceof ORPCError && error.code === 'BAD_REQUEST')
                  return open(input);
                throw error;
              })
            : await open(input);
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
              if (wasActive && !disposed && samePrincipal(userId, sessionId))
                onDisconnected?.();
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
