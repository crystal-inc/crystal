import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { LocalAiHost } from '@/platform';
import {
  type AgentModelDiscovery,
  LocalAiAssignmentSchema,
  LocalAiDeviceFrameSchema,
} from '@repo/api-contracts';

type ConnectionBinding = { deviceId: string; connectionId: string };
type ConnectionStart = ConnectionBinding & {
  /** Fresh registration result, returned only to callers opening this connection. */
  registrationDiscovery?: AgentModelDiscovery;
};

export interface LocalAiConnection {
  start(): Promise<ConnectionStart>;
  dispose(): Promise<void>;
  current(): ConnectionBinding | null;
}

/** Owns one authenticated device connection and its publication receipts. */
export function createLocalAiConnection({
  host,
  session,
  api,
}: {
  host: LocalAiHost;
  session: BrowserAuthSession;
  api: ApiClient;
}): LocalAiConnection {
  let disposed = false;
  let boundUser: string | null = null;
  let active: ConnectionBinding | null = null;
  let opening: Promise<ConnectionStart> | null = null;
  let controller: AbortController | null = null;
  let processing: Promise<void> | null = null;
  let removeCanvas: (() => void) | null = null;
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
            await host.bindPrincipal(userId);
            boundUser = userId;
          }
          if (disposed || !samePrincipal(userId, sessionId))
            throw new Error('LOCAL_AI_SESSION_CHANGED');
          const deviceId = await host.deviceId();
          const publicKey = await host.publicKey();
          const discovery = await host.discover();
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
          const first = await iterator.next();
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
          const unsubscribeCanvas = host.onCanvasRequest(async (request) => {
            if (
              !active ||
              request.deviceId !== active.deviceId ||
              request.connectionId !== active.connectionId ||
              !samePrincipal(userId, sessionId)
            )
              throw new Error('LOCAL_AI_STALE_CANVAS_REQUEST');
            return api.localAi.canvas(request);
          });
          removeCanvas = unsubscribeCanvas;
          processing = (async () => {
            try {
              while (!abort.signal.aborted) {
                const nextFrame = await iterator.next();
                if (nextFrame.done) break;
                const frame = LocalAiDeviceFrameSchema.parse(nextFrame.value);
                if (frame.kind === 'media-chunk')
                  await host.receiveMedia(frame.chunk);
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
              if (active === binding) active = null;
              if (removeCanvas === unsubscribeCanvas) {
                removeCanvas();
                removeCanvas = null;
              }
              await Promise.allSettled(owned.values());
            }
          })();
          void processing.catch(() => undefined);
          return { ...binding, registrationDiscovery: discovery };
        } catch (error) {
          controller?.abort();
          controller = null;
          active = null;
          removeCanvas?.();
          removeCanvas = null;
          await host.bindPrincipal(null).catch(() => undefined);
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
      removeCanvas?.();
      removeCanvas = null;
      await host.bindPrincipal(null).catch(() => undefined);
      await Promise.allSettled(
        [opening, processing, ...owned.values()].filter(
          (value) => value !== null,
        ),
      );
      // A bind already in flight may finish after the first retirement.
      await host.bindPrincipal(null).catch(() => undefined);
      boundUser = null;
    },
  };
}
