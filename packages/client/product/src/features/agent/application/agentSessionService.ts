import type { QueryClient } from '@tanstack/react-query';
import { createQueryClient } from '@/shared/api/queryClient';
import { createAgentMetadataQueries } from '../queries/agentMetadataQueries';
import {
  getWorkspaceDocumentRef,
  getWorkspaceOriginKind,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  createAgentComposerDrafts,
  type AgentComposerDrafts,
} from './agentComposerDrafts';
import {
  resolveLocalAgentFile,
  type AgentFileReference,
} from './resolveLocalAgentFile';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  assertWorkspaceCanEdit,
  WorkspaceEditDeniedError,
  getWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import type {
  AgentAvailabilityDiagnostic,
  AgentEditorContext,
  AgentLookImage,
  AgentSessionModelOption,
  AgentSessionSummary,
  AgentUndoTurnResult,
} from '@repo/api-contracts';
import {
  LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
  type AiDeviceConnection,
  type AiDeviceConnectionStatus,
} from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import type { RequestAuthorization } from '@/features/auth/authSession';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { activeAgentTurn } from '../domain/agentTimeline';
import { uploadAgentAttachments } from './uploadAgentAttachments';
import {
  createAgentCanvasActivityRegistry,
  type AgentCanvasActivityRegistry,
} from './agentCanvasActivityRegistry';
import {
  createAgentTimelineRegistry,
  type AgentTimelineRegistry,
} from './agentTimelineRegistry';
import { createAgentEventTransport } from './agentEventTransport';

export interface AgentModelCatalog {
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
}

export type AgentChatLaunch = Pick<
  AgentSessionService,
  'createSession' | 'sendMessage'
>;

export interface AgentSessionService {
  readonly queries: ReturnType<typeof createAgentMetadataQueries>;
  /** One original document/request acquisition for session creation and its first send. */
  captureLaunch(documentId: string): AgentChatLaunch;
  /** Capture a foreground document reader before subscribing to existing history. */
  openReader?(documentId: string, sessionId: string, libraryId?: string): void;
  /** The models a new session for this document may pin (a local document: the device agent's). */
  listModels(documentId?: string): Promise<AgentModelCatalog>;
  listSessions(
    documentId: string,
    libraryId?: string,
  ): Promise<readonly AgentSessionSummary[]>;
  /** Whether a message for this document may carry attachments (the on-device agent takes none). */
  attachmentsAvailable?(documentId: string): boolean;
  createSession(
    input: Readonly<{ documentId: string; model: AgentSessionModelOption }>,
  ): Promise<AgentSessionSummary>;
  sendMessage(
    input: Readonly<{
      documentId: string;
      sessionId: string;
      text: string;
      editorContext: AgentEditorContext;
      attachments?: readonly AiAttachmentRef[];
      attachmentIds?: readonly string[];
      localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
      fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
    }>,
  ): Promise<Readonly<{ turnId: string }>>;
  /** Registers only files selected through the native picker; the host verifies the picker grant. */
  registerPickedFile(
    input: Readonly<{ documentId: string; path: string }>,
  ): ReturnType<typeof resolveLocalAgentFile>;
  readLocalFile(
    input: Readonly<{ documentId: string; reference: AgentFileReference }>,
  ): ReturnType<typeof resolveLocalAgentFile>;
  openLocalFile(
    input: Readonly<{ documentId: string; reference: AgentFileReference }>,
  ): Promise<void>;
  cancelTurn(turnId: string): Promise<'requested' | 'already-ended'>;
  isStopping(turnId: string): boolean;
  subscribeStatus(listener: () => void): () => void;
  getConnectionStatus(
    sessionId: string | null,
    documentId?: string,
  ): AiDeviceConnectionStatus;
  retryConnection(sessionId: string | null, documentId?: string): Promise<void>;
  listUndoableTurns(sessionId: string): Promise<readonly string[]>;
  undoTurn(turnId: string): Promise<AgentUndoTurnResult>;
  readAttachment(
    input: Readonly<{ sessionId: string; attachmentId: string }>,
  ): Promise<import('@repo/api-contracts').AgentAttachmentContent>;
  readLookImage(
    input: Readonly<{ sessionId: string; assetRef: string }>,
  ): Promise<AgentLookImage>;
  readonly drafts: AgentComposerDrafts;
  readonly timelines: AgentTimelineRegistry;
  readonly canvas: AgentCanvasActivityRegistry;
  dispose(): void;
}

export interface AgentRequestCapture {
  readonly api: Pick<ApiClient, 'agent'>;
  getAuthorization(): Promise<RequestAuthorization>;
  readonly signal?: AbortSignal;
  /** Exact immutable API/account/resource-link origin; never included in diagnostics. */
  readonly eventScope?: string;
  /**
   * The agent runs on this device (a local document): its own models, no device
   * connection to establish or rebind; attachments stay in the helper. Its lifetime is the product's,
   * so switching between it and a hosted origin retires neither.
   */
  readonly onDevice?: true;
  readonly upload?: typeof uploadStagedBytes;
  readonly uploadBaseUrl?: string;
}

/** The device agent ignores the device grant; the contract still requires one. */
const ON_DEVICE_GRANT = { deviceId: 'on-device', connectionId: 'on-device' };
export interface AgentSessionServiceDependencies {
  queryClient?: QueryClient;
  waitForDocument?(documentId: string): Promise<void>;
  captureRequest?(documentId?: string, libraryId?: string): AgentRequestCapture;
  /** Whether this document's agent accepts attachments; absent: always. */
  attachmentsAvailable?(documentId: string): boolean;
  readonly api: Pick<ApiClient, 'agent'>;
  connectDevice(): Promise<AiDeviceConnection>;
  retryDeviceConnection?(): Promise<AiDeviceConnection>;
  getDeviceConnectionStatus?(): AiDeviceConnectionStatus;
  subscribeDeviceConnectionStatus?(listener: () => void): () => void;
  discoverDeviceModels?(): Promise<readonly AgentAvailabilityDiagnostic[]>;
  subscribeDeviceConnected?: (
    listener: (
      device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    ) => void,
  ) => () => void;
  readonly uploadBaseUrl: string;
  getAuthorization(): Promise<RequestAuthorization>;
  readonly upload?: typeof uploadStagedBytes;
  localFiles?(): import('@/platform').LocalAiHost['localFile'];
  localDevice?():
    | Pick<import('@/platform').LocalAiHost, 'localFile' | 'deviceId'>
    | undefined;
  readonly graceMs?: number;
  readonly reconnectDelaysMs?: readonly number[];
  readonly rebindRetryDelayMs?: number;
}

/**
 * The product's one client of the `agent` contract. Sessions are server state (no IndexedDB): this
 * lists, creates and drives them, and owns the live event streams the chat renders.
 */
export function createAgentSessionService(
  deps: AgentSessionServiceDependencies,
): AgentSessionService {
  const drafts = createAgentComposerDrafts();
  const queries = createAgentMetadataQueries(
    deps.queryClient ?? createQueryClient(),
    {
      scope: documentScope,
      models: (signal, documentId, libraryId) =>
        readModels(signal, documentId, libraryId),
      sessions: (documentId, signal, libraryId) =>
        readSessions(documentId, signal, libraryId),
    },
  );
  const eventTransport = createAgentEventTransport<AgentRequestCapture>({
    openBatch: (request, sessions, signal) =>
      request.api.agent.eventsMany({ sessions: [...sessions] }, { signal }),
  });
  const serviceLifetime = new AbortController();
  const mutationGuards = new WeakMap<AgentRequestCapture, () => void>();
  const requestLibraries = new WeakMap<AgentRequestCapture, string>();
  const assertMutation = (request: AgentRequestCapture) => {
    serviceLifetime.signal.throwIfAborted();
    request.signal?.throwIfAborted();
    mutationGuards.get(request)?.();
  };
  const sessionRequests = new Map<string, AgentRequestCapture>();
  const pendingSends = new Map<string, Set<Promise<boolean>>>();
  const unresolvedSessions = new Set<string>();
  const turnRecoveries = new Map<
    string,
    { sessionId: string; pending: Promise<AgentRequestCapture> }
  >();
  const readerRequests = new Map<string, AgentRequestCapture>();
  const turnRequests = new Map<string, AgentRequestCapture>();
  // Canonical requests owned by this service and retired with their captured account.
  const turnSessions = new Map<string, string>();
  const stopRequests = new Map<
    string,
    {
      sessionId: string | undefined;
      request: Promise<AgentRequestCapture>;
      accepted: boolean;
      release?: () => void;
      work?: Promise<'requested' | 'already-ended'>;
    }
  >();
  const statusListeners = new Set<() => void>();
  const changedStatus = () => {
    for (const listener of statusListeners) listener();
  };
  const retireStop = (turnId: string): boolean => {
    const stop = stopRequests.get(turnId);
    if (!stop) return false;
    stopRequests.delete(turnId);
    stop.release?.();
    return true;
  };
  const attemptStop = (
    turnId: string,
  ): Promise<'requested' | 'already-ended'> => {
    const stop = stopRequests.get(turnId);
    if (!stop || stop.accepted) return Promise.resolve('requested');
    if (stop.work) return stop.work;
    const work = (async () => {
      const request = await stop.request;
      request.signal?.throwIfAborted();
      if (disposed || stopRequests.get(turnId) !== stop)
        throw new Error('Agent stop request retired.');
      const { result } = await request.api.agent.cancelTurn({ turnId });
      request.signal?.throwIfAborted();
      if (stopRequests.get(turnId) === stop) {
        if (result === 'already-ended') retireStop(turnId);
        else stop.accepted = true;
        changedStatus();
      }
      return result;
    })().catch((error: unknown) => {
      const code = orpcErrorCode(error);
      if (
        code === 'UNAUTHORIZED' ||
        code === 'FORBIDDEN' ||
        code === 'AGENT_NOT_FOUND' ||
        code === 'AGENT_ACCESS_DENIED'
      ) {
        if (stopRequests.get(turnId) === stop) {
          retireStop(turnId);
          changedStatus();
        }
      }
      throw error;
    });
    stop.work = work;
    void work
      .finally(() => {
        if (stop.work === work) delete stop.work;
      })
      .catch(() => undefined);
    return work;
  };
  const retryPendingStops = async (sessionId: string) => {
    for (const [turnId, stop] of stopRequests)
      if (stop.sessionId === sessionId && !stop.accepted) {
        try {
          await attemptStop(turnId);
        } catch (error) {
          // A definitive access/session answer retires this Stop; outages keep it pending.
          if (stopRequests.has(turnId)) throw error;
        }
      }
  };
  let activeSignal: AbortSignal | undefined;
  const clearCaptured = () => {
    sessionRequests.clear();
    readerRequests.clear();
    pendingSends.clear();
    unresolvedSessions.clear();
    turnRecoveries.clear();
    turnRequests.clear();
    turnSessions.clear();
    for (const turnId of stopRequests.keys()) retireStop(turnId);
    changedStatus();
    sessionLocations.clear();
    reboundConnection.clear();
    for (const timer of rebindTimers.values()) clearTimeout(timer);
    rebindTimers.clear();
    rebindWork.clear();
    rebindAttempts.clear();
    eventTransport.clear();
    timelines.dispose();
  };
  const retireOwner = () => {
    activeSignal?.removeEventListener('abort', retireOwner);
    activeSignal = undefined;
    connectedDevice = null;
    drafts.clear();
    clearCaptured();
    queries.clear();
  };
  function documentScope(documentId: string, libraryId?: string) {
    const doc = getCurrentDoc();
    const ref =
      doc?.id === documentId ? getWorkspaceDocumentRef(doc) : undefined;
    const provenLibrary =
      libraryId ??
      (ref?.origin.kind === 'local' ? ref.origin.libraryId : undefined);
    return {
      // Account/origin ownership is the query generation; libraries may share raw IDs.
      key: provenLibrary
        ? JSON.stringify(['local', provenLibrary, documentId])
        : documentId,
      libraryId: provenLibrary,
    };
  }
  const capture = (
    documentId?: string,
    libraryId?: string,
  ): AgentRequestCapture => {
    if (disposed) throw new Error('Agent session service is disposed');
    const provenLibrary = documentId
      ? documentScope(documentId, libraryId).libraryId
      : undefined;
    const source = deps.captureRequest?.(documentId, provenLibrary) ?? deps;
    const request: AgentRequestCapture = {
      ...source,
      getAuthorization: () => source.getAuthorization(),
    };
    if (provenLibrary) requestLibraries.set(request, provenLibrary);
    const doc = getCurrentDoc();
    const authority =
      doc && doc.id === documentId ? getWorkspaceEditAuthority(doc) : undefined;
    if (authority) mutationGuards.set(request, authority.assertCanEdit);
    request.signal?.throwIfAborted();
    if (!request.onDevice && request.signal !== activeSignal) {
      const previous = activeSignal;
      activeSignal?.removeEventListener('abort', retireOwner);
      if (activeSignal) {
        drafts.clear();
        clearCaptured();
      }
      activeSignal = request.signal;
      activeSignal?.addEventListener('abort', retireOwner, { once: true });
      // Initial request acquisition must not cancel the query acquiring it.
      if (previous) queries.clear();
    }
    return request;
  };
  const forSession = (sessionId: string): AgentRequestCapture => {
    const request = sessionRequests.get(sessionId);
    if (request) {
      request.signal?.throwIfAborted();
      return request;
    }
    if (deps.captureRequest)
      throw new Error(
        'Agent session origin is unavailable. Open its document first.',
      );
    return deps;
  };
  const forTurn = async (turnId: string): Promise<AgentRequestCapture> => {
    const request =
      turnRequests.get(turnId) ?? (await turnRecoveries.get(turnId)?.pending);
    if (request) {
      request.signal?.throwIfAborted();
      return request;
    }
    if (deps.captureRequest)
      throw new Error(
        'Agent turn origin is unavailable. Reload its history first.',
      );
    return deps;
  };
  const rememberRecoveredTurn = (
    sessionId: string,
    turnId: string,
    request: AgentRequestCapture,
    signal: AbortSignal,
  ) => {
    turnSessions.set(turnId, sessionId);
    if (turnRequests.get(turnId)?.signal?.aborted) turnRequests.delete(turnId);
    if (turnRequests.has(turnId) || turnRecoveries.has(turnId)) return;
    const sends = [...(pendingSends.get(sessionId) ?? [])];
    if (!sends.length && !unresolvedSessions.has(sessionId)) {
      turnRequests.set(turnId, request);
      return;
    }
    const pending = (async () => {
      const outcomes = await new Promise<boolean[]>((resolve, reject) => {
        const abort = () => {
          clean();
          reject(new Error('Agent recovery reader retired.'));
        };
        const clean = () => {
          signal.removeEventListener('abort', abort);
          request.signal?.removeEventListener('abort', abort);
        };
        signal.addEventListener('abort', abort, { once: true });
        request.signal?.addEventListener('abort', abort, { once: true });
        if (signal.aborted || request.signal?.aborted) {
          abort();
          return;
        }
        void Promise.all(sends).then((outcomes) => {
          clean();
          resolve(outcomes);
        });
      });
      signal.throwIfAborted();
      request.signal?.throwIfAborted();
      const original = turnRequests.get(turnId);
      if (original) return original;
      if (
        unresolvedSessions.has(sessionId) ||
        outcomes.some((success) => !success)
      )
        throw Object.assign(
          new Error('Agent turn origin needs a fresh foreground recovery.'),
          { code: 'AGENT_TURN_ORIGIN_UNRESOLVED' },
        );
      turnRequests.set(turnId, request);
      return request;
    })();
    void pending.catch(() => undefined);
    turnRecoveries.set(turnId, { sessionId, pending });
  };
  const sessionLocations = new Map<
    string,
    AgentSessionSummary['model']['executionLocation']
  >();
  let disposed = false;
  let connectedDevice: Extract<
    AiDeviceConnection,
    { kind: 'connected' }
  > | null = null;
  let deviceDiscoveryRevision = 0;
  const reboundConnection = new Map<string, string>();
  const rebindTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const rebindWork = new Map<string, Promise<void>>();
  // Canonical reconnect state, scoped to the captured account and each session/connection.
  const rebindAttempts = new Map<
    string,
    {
      connectionId: string;
      count: number;
      exhausted: boolean;
      awaitingDiscovery?: boolean;
    }
  >();
  const MAX_REBIND_ATTEMPTS = 4;
  const rebindWhenConnected = (
    sessionId: string,
    device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    waitMs = 0,
    request = forSession(sessionId),
  ): void => {
    if (
      reboundConnection.get(sessionId) === device.connectionId ||
      rebindWork.has(sessionId)
    )
      return;
    let attempt = rebindAttempts.get(sessionId);
    if (!attempt || attempt.connectionId !== device.connectionId) {
      attempt = {
        connectionId: device.connectionId,
        count: 0,
        exhausted: false,
      };
      rebindAttempts.set(sessionId, attempt);
    }
    if (attempt.exhausted) return;
    const currentAttempt = attempt;
    const old = rebindTimers.get(sessionId);
    if (old !== undefined) clearTimeout(old);
    if (disposed || request.signal?.aborted) return;
    const timer = setTimeout(() => {
      rebindTimers.delete(sessionId);
      if (
        disposed ||
        request.signal?.aborted ||
        connectedDevice?.connectionId !== device.connectionId
      )
        return;
      currentAttempt.count++;
      let discoveryRevision = deviceDiscoveryRevision;
      const work = retryPendingStops(sessionId)
        .then(() => {
          request.signal?.throwIfAborted();
          if (disposed || connectedDevice?.connectionId !== device.connectionId)
            throw new Error('Agent connection retired.');
          discoveryRevision = deviceDiscoveryRevision;
          return request.api.agent.rebindSession({
            sessionId,
            device: {
              deviceId: device.deviceId,
              connectionId: device.connectionId,
            },
          });
        })
        .then(() => {
          if (
            disposed ||
            request.signal?.aborted ||
            connectedDevice?.connectionId !== device.connectionId
          )
            return;
          reboundConnection.set(sessionId, device.connectionId);
          if (rebindAttempts.get(sessionId) === currentAttempt)
            rebindAttempts.delete(sessionId);
        })
        .catch((error: unknown) => {
          if (rebindWork.get(sessionId) === work) rebindWork.delete(sessionId);
          if (
            disposed ||
            request.signal?.aborted ||
            connectedDevice?.connectionId !== device.connectionId
          )
            return;
          const code = orpcErrorCode(error);
          // A newer catalogue may have arrived before this older request failed.
          if (
            code === 'AGENT_MODEL_UNAVAILABLE' &&
            discoveryRevision !== deviceDiscoveryRevision
          ) {
            if (rebindAttempts.get(sessionId) === currentAttempt)
              rebindAttempts.delete(sessionId);
            rebindWhenConnected(sessionId, device, 0, request);
            return;
          }
          const permanent =
            code === 'AGENT_NOT_FOUND' ||
            code === 'AGENT_MODEL_UNAVAILABLE' ||
            code === 'UNAUTHORIZED' ||
            code === 'FORBIDDEN' ||
            code === 'AGENT_ACCESS_DENIED' ||
            code === 'LOCAL_AI_ACCESS_DENIED';
          currentAttempt.awaitingDiscovery = code === 'AGENT_MODEL_UNAVAILABLE';
          if (permanent || currentAttempt.count >= MAX_REBIND_ATTEMPTS) {
            currentAttempt.exhausted = true;
          } else
            rebindWhenConnected(
              sessionId,
              device,
              deps.rebindRetryDelayMs ?? 1_000,
              request,
            );
        })
        .finally(() => {
          if (rebindWork.get(sessionId) === work) rebindWork.delete(sessionId);
          changedStatus();
          if (
            !disposed &&
            !request.signal?.aborted &&
            connectedDevice &&
            connectedDevice.connectionId !== device.connectionId
          )
            rebindWhenConnected(sessionId, connectedDevice, 0, request);
        });
      rebindWork.set(sessionId, work);
      changedStatus();
    }, waitMs);
    rebindTimers.set(sessionId, timer);
    changedStatus();
  };
  let acquiringModelConnection = 0;
  const unsubscribeDevice = deps.subscribeDeviceConnected?.((device) => {
    const changed = connectedDevice?.connectionId !== device.connectionId;
    deviceDiscoveryRevision++;
    connectedDevice = device;
    // A model read acquires this connection itself; its announcement must not
    // cancel the query before connectDevice returns.
    if (changed && acquiringModelConnection === 0)
      void queries.invalidateModels();
    for (const [sessionId, location] of sessionLocations) {
      if (location !== 'device' || sessionRequests.get(sessionId)?.onDevice)
        continue;
      // The same connection is announced again after discovery is published.
      // Only a missing model gains a new attempt from that changed catalogue.
      const attempt = rebindAttempts.get(sessionId);
      if (
        attempt?.connectionId === device.connectionId &&
        attempt.awaitingDiscovery
      )
        rebindAttempts.delete(sessionId);
      rebindWhenConnected(sessionId, device);
    }
  });
  const unsubscribeDeviceStatus =
    deps.subscribeDeviceConnectionStatus?.(changedStatus);
  const timelines = createAgentTimelineRegistry({
    open: (sessionId) => {
      const request = readerRequests.get(sessionId) ?? forSession(sessionId);
      return async (sinceSeq, signal) => {
        await retryPendingStops(sessionId);
        signal.throwIfAborted();
        request.signal?.throwIfAborted();
        const events = await eventTransport.open(
          request,
          sessionId,
          sinceSeq,
          signal,
        );
        return (async function* () {
          for await (const event of events) {
            if (disposed || signal.aborted || request.signal?.aborted) return;
            // Recovered actions inherit this immutable reader, never a later URL/reader.
            if ('turnId' in event && event.turnId)
              rememberRecoveredTurn(sessionId, event.turnId, request, signal);
            if (
              !('kind' in event) &&
              event.turnId &&
              event.sessionPath.length === 0 &&
              ['turn.completed', 'turn.failed', 'turn.cancelled'].includes(
                event.payload.kind,
              ) &&
              retireStop(event.turnId)
            )
              changedStatus();
            yield event;
          }
        })();
      };
    },
    ...(deps.graceMs === undefined ? {} : { graceMs: deps.graceMs }),
    ...(deps.reconnectDelaysMs
      ? { reconnectDelaysMs: deps.reconnectDelaysMs }
      : {}),
  });
  const canvas = createAgentCanvasActivityRegistry({
    timelines,
    observeSessions: (documentId, notify, active, libraryId) =>
      queries.observeSessions(documentId, notify, active, libraryId),
  });
  const crystalOnly = async (
    diagnostic: AgentAvailabilityDiagnostic,
    request: AgentRequestCapture,
    signal: AbortSignal,
  ): Promise<AgentModelCatalog> => ({
    models: (await request.api.agent.listModels({}, { signal })).models,
    diagnostics: [diagnostic],
  });
  const createSession = async (
    { documentId, model }: Parameters<AgentSessionService['createSession']>[0],
    request = capture(documentId),
  ): Promise<AgentSessionSummary> => {
    assertMutation(request);
    let created: AgentSessionSummary;
    if (request.onDevice)
      created = await request.api.agent.createSession({
        documentId,
        model: {
          kind: 'device',
          offeringId: model.id,
          device: ON_DEVICE_GRANT,
        },
      });
    else if (model.executionLocation === 'crystal')
      created = await request.api.agent.createSession({
        documentId,
        model: { kind: 'crystal', modelId: model.id },
      });
    else {
      const device = await deps.connectDevice();
      if (device.kind === 'unavailable')
        throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
      assertMutation(request);
      created = await request.api.agent.createSession({
        documentId,
        model: {
          kind: 'device',
          offeringId: model.id,
          device: {
            deviceId: device.deviceId,
            connectionId: device.connectionId,
          },
        },
      });
    }
    assertMutation(request);
    sessionRequests.set(created.sessionId, request);
    sessionLocations.set(created.sessionId, created.model.executionLocation);
    void queries.invalidateSessions(documentId, requestLibraries.get(request));
    return created;
  };

  const sendMessage = async (
    {
      documentId,
      sessionId,
      text,
      editorContext,
      attachments = [],
      attachmentIds: existingAttachmentIds = [],
      localFiles: existingLocalFiles = [],
      fileMentions: existingFileMentions = [],
    }: Parameters<AgentSessionService['sendMessage']>[0],
    request = capture(documentId),
  ) => {
    assertMutation(request);
    let complete!: (success: boolean) => void;
    const settled = new Promise<boolean>((resolve) => {
      complete = resolve;
    });
    const group = pendingSends.get(sessionId) ?? new Set<Promise<boolean>>();
    group.add(settled);
    pendingSends.set(sessionId, group);
    let successful = false;
    try {
      if (
        !sessionRequests.has(sessionId) ||
        sessionRequests.get(sessionId)?.signal?.aborted
      )
        sessionRequests.set(sessionId, request);
      readerRequests.set(sessionId, request);
      await retryPendingStops(sessionId);
      assertMutation(request);
      const current = timelines.getSnapshot(sessionId);
      // A live or locally accepted turn keeps its stream and accumulated deltas.
      // Idle sends still renew the reader's captured origin for a new turn.
      if (
        current.connection === 'closed' ||
        (activeAgentTurn(current.timeline) === null &&
          current.pending.length === 0)
      )
        timelines.reset(sessionId);
      if (!sessionLocations.has(sessionId)) {
        for (const session of (
          await request.api.agent.listSessions({ documentId })
        ).sessions)
          sessionLocations.set(
            session.sessionId,
            session.model.executionLocation,
          );
      }
      let deviceId: string | undefined;
      if (!request.onDevice && sessionLocations.get(sessionId) === 'device') {
        const device = await deps.connectDevice();
        if (device.kind === 'unavailable')
          throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        await request.api.agent.rebindSession({
          sessionId,
          device: {
            deviceId: device.deviceId,
            connectionId: device.connectionId,
          },
        });
        assertMutation(request);
        if (
          connectedDevice &&
          connectedDevice.connectionId !== device.connectionId
        )
          throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        reboundConnection.set(sessionId, device.connectionId);
        rebindAttempts.delete(sessionId);
        changedStatus();
        deviceId = device.deviceId;
      }
      if (attachments.length > 0 && existingAttachmentIds.length > 0)
        throw new Error('AGENT_ATTACHMENTS_AMBIGUOUS');
      assertMutation(request);
      const localFiles: import('@repo/api-contracts').AgentLocalFile[] = [
        ...existingLocalFiles,
      ];
      const remote: AiAttachmentRef[] = [];
      const register = deviceId ? deps.localFiles?.() : undefined;
      const localPaths = new Map<string, string>();
      for (const attachment of attachments) {
        if (!register || !attachment.path || attachment.kind === 'link') {
          remote.push(attachment);
          continue;
        }
        const file = await register({
          action: 'register',
          path: attachment.path,
        });
        if (!file || file.deviceId !== deviceId)
          throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
        localPaths.set(attachment.id, file.path);
        localFiles.push({
          deviceId: file.deviceId,
          path: file.path,
          name: file.name,
          mediaType: file.mediaType,
          byteLength: file.byteLength,
          modifiedAt: file.modifiedAt,
        });
      }
      // TODO(web): verify File transfer, object-URL lifetime and history after reload when enabling web agents.
      const attachmentIds =
        existingAttachmentIds.length > 0
          ? [...existingAttachmentIds]
          : remote.length === 0
            ? []
            : await uploadAgentAttachments({
                sessionId,
                attachments: remote,
                gateway: request.api.agent,
                baseUrl: request.uploadBaseUrl ?? deps.uploadBaseUrl,
                getAuthorization: request.getAuthorization,
                ...((request.upload ?? deps.upload)
                  ? { upload: request.upload ?? deps.upload }
                  : {}),
                signal: request.signal
                  ? AbortSignal.any([request.signal, serviceLifetime.signal])
                  : serviceLifetime.signal,
                assertActive: () => assertMutation(request),
              });
      const fileMentions: import('@repo/api-contracts').AgentFileMention[] =
        attachments.length
          ? attachments.map((attachment, index) => {
              const path = localPaths.get(attachment.id);
              const attachmentId = attachmentIds[remote.indexOf(attachment)];
              let source: import('@repo/api-contracts').AgentFileMention['source'];
              if (path) source = { kind: 'local-file', path };
              else if (attachmentId)
                source = { kind: 'attachment', attachmentId };
              else throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
              return {
                id: `F${index + 1}`,
                name: attachment.name,
                kind: attachment.kind,
                source,
              };
            })
          : [...existingFileMentions];
      assertMutation(request);
      const { turnId } = await request.api.agent.sendMessage({
        sessionId,
        text,
        attachmentIds: [...attachmentIds],
        ...(fileMentions.length ? { fileMentions } : {}),
        ...(localFiles.length ? { localFiles } : {}),
        editorContext: {
          pageId: editorContext.pageId,
          selectedIds: [...editorContext.selectedIds],
        },
      });
      const snapshot = timelines.getSnapshot(sessionId);
      const knownTurn =
        turnRequests.has(turnId) ||
        snapshot.timeline.turns.some((turn) => turn.turnId === turnId) ||
        snapshot.pending.some((turn) => turn.turnId === turnId);
      if (!turnRequests.has(turnId)) turnRequests.set(turnId, request);
      turnSessions.set(turnId, sessionId);
      successful = true;
      // Steering returns the active turn. Its ordered message event owns the new
      // bubble; replaying optimistic turn setup would overwrite the active scope.
      if (!knownTurn) {
        timelines.notePending(sessionId, {
          turnId,
          text,
          ...(fileMentions.length ? { fileMentions } : {}),
          ...(localFiles.length ? { localFiles } : {}),
          ...(attachmentIds.length ? { attachmentIds } : {}),
        });
        canvas.notePending(
          documentId,
          sessionId,
          turnId,
          editorContext.selectedIds,
          editorContext.pageId,
        );
      }
      void queries.invalidateSessions(
        documentId,
        requestLibraries.get(request),
      );
      return { turnId };
    } finally {
      if (!successful && !request.signal?.aborted)
        unresolvedSessions.add(sessionId);
      group.delete(settled);
      if (!group.size && pendingSends.get(sessionId) === group)
        pendingSends.delete(sessionId);
      complete(successful);
    }
  };

  const accessLocalFile = async (
    {
      documentId,
      reference,
    }: { documentId: string; reference: AgentFileReference },
    action: 'resolve' | 'open' | 'register',
  ) => {
    const request = capture(documentId);
    if (request.onDevice) {
      assertMutation(request);
      const host = deps.localDevice?.();
      if (!host?.localFile) return null;
      const localFile = host.localFile.bind(host);
      const file =
        action === 'register'
          ? await localFile({ action, path: reference.path })
          : await resolveLocalAgentFile(
              {
                deviceId: async () => {
                  assertMutation(request);
                  const id = await host.deviceId();
                  assertMutation(request);
                  return id;
                },
                localFile: async (input) => {
                  assertMutation(request);
                  const resolved = await localFile(input);
                  assertMutation(request);
                  return resolved;
                },
              },
              documentId,
              reference,
              action,
            );
      assertMutation(request);
      return file;
    }
    const device = await deps.connectDevice();
    request.signal?.throwIfAborted();
    if (device.kind !== 'connected') return null;
    const localFile = deps.localFiles?.();
    const file =
      action === 'register'
        ? ((await localFile?.({ action, path: reference.path })) ?? null)
        : await resolveLocalAgentFile(
            { deviceId: async () => device.deviceId, localFile },
            documentId,
            reference,
            action,
          );
    request.signal?.throwIfAborted();
    return file;
  };

  async function readSessions(
    documentId: string,
    querySignal: AbortSignal,
    libraryId?: string,
  ) {
    const request = capture(documentId, libraryId);
    const signal = AbortSignal.any([
      querySignal,
      ...(request.signal ? [request.signal] : []),
    ]);
    await deps.waitForDocument?.(documentId);
    signal.throwIfAborted();
    const sessions = (
      await request.api.agent.listSessions({ documentId }, { signal })
    ).sessions;
    signal.throwIfAborted();
    if (disposed) throw new Error('Agent session service is disposed');
    for (const session of sessions) {
      if (
        !sessionRequests.has(session.sessionId) ||
        sessionRequests.get(session.sessionId)?.signal?.aborted
      )
        sessionRequests.set(session.sessionId, request);
      sessionLocations.set(session.sessionId, session.model.executionLocation);
      if (
        !request.onDevice &&
        session.model.executionLocation === 'device' &&
        connectedDevice
      )
        rebindWhenConnected(session.sessionId, connectedDevice);
    }
    if (
      !request.onDevice &&
      sessions.some(
        (session) => session.model.executionLocation === 'device',
      ) &&
      !connectedDevice
    )
      void deps.connectDevice().catch(() => undefined);
    return sessions;
  }

  const listSessions = (documentId: string, libraryId?: string) => {
    capture(documentId, libraryId);
    return queries.sessions(documentId, libraryId);
  };
  async function readModels(
    querySignal: AbortSignal,
    documentId?: string,
    libraryId?: string,
  ): Promise<AgentModelCatalog> {
    const request = capture(documentId, libraryId);
    const signal = AbortSignal.any([
      querySignal,
      ...(request.signal ? [request.signal] : []),
    ]);
    signal.throwIfAborted();
    if (request.onDevice) {
      const { models } = await request.api.agent.listModels({}, { signal });
      signal.throwIfAborted();
      return { models, diagnostics: [] };
    }
    const device = await (async () => {
      acquiringModelConnection++;
      try {
        return await deps.connectDevice();
      } finally {
        acquiringModelConnection--;
      }
    })();
    signal.throwIfAborted();
    if (device.kind === 'unavailable')
      return crystalOnly(device.diagnostic, request, signal);
    let diagnostics: readonly AgentAvailabilityDiagnostic[] = [];
    if (deps.discoverDeviceModels) {
      try {
        diagnostics = await deps.discoverDeviceModels();
      } catch {
        diagnostics = [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC];
      }
    }
    signal.throwIfAborted();
    try {
      const { models } = await request.api.agent.listModels(
        {
          device: {
            deviceId: device.deviceId,
            connectionId: device.connectionId,
          },
        },
        { signal },
      );
      signal.throwIfAborted();
      return { models, diagnostics };
    } catch (error) {
      if (orpcErrorCode(error) !== 'AGENT_MODEL_UNAVAILABLE') throw error;
      return crystalOnly(
        LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
        request,
        signal,
      );
    }
  }
  return {
    captureLaunch(documentId) {
      const doc = getCurrentDoc();
      if (!doc || doc.id !== documentId) throw new WorkspaceEditDeniedError();
      assertWorkspaceCanEdit(doc);
      const request = capture(documentId);
      const assertOriginal = (id: string) => {
        if (id !== documentId) throw new WorkspaceEditDeniedError();
        assertWorkspaceCanEdit(doc);
        assertMutation(request);
      };
      return {
        createSession(input) {
          assertOriginal(input.documentId);
          return createSession(input, request);
        },
        sendMessage(input) {
          assertOriginal(input.documentId);
          return sendMessage(input, request);
        },
      };
    },
    openReader(documentId, sessionId, libraryId) {
      const request = capture(documentId, libraryId);
      unresolvedSessions.delete(sessionId);
      for (const [turnId, recovery] of turnRecoveries)
        if (recovery.sessionId === sessionId) turnRecoveries.delete(turnId);
      if (
        !sessionRequests.has(sessionId) ||
        sessionRequests.get(sessionId)?.signal?.aborted
      )
        sessionRequests.set(sessionId, request);
      readerRequests.set(sessionId, request);
      timelines.reset(sessionId);
    },
    queries,
    listModels(documentId) {
      const request = capture(documentId);
      return queries.models(
        documentId,
        requestLibraries.get(request),
        request.onDevice,
      );
    },
    listSessions,
    attachmentsAvailable: (documentId) =>
      deps.attachmentsAvailable?.(documentId) ?? true,
    createSession: (input) => createSession(input),
    sendMessage: (input) => sendMessage(input),
    registerPickedFile: ({ documentId, path }) =>
      accessLocalFile({ documentId, reference: { path } }, 'register'),
    readLocalFile: (input) => accessLocalFile(input, 'resolve'),
    openLocalFile: async (input) => {
      await accessLocalFile(input, 'open');
    },
    isStopping: (turnId) => stopRequests.has(turnId),
    subscribeStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    getConnectionStatus(sessionId, documentId) {
      if (
        (sessionId !== null && sessionRequests.get(sessionId)?.onDevice) ||
        (documentId && getWorkspaceOriginKind(documentId) === 'local')
      )
        return 'idle';
      if (sessionId !== null && sessionLocations.get(sessionId) === 'device') {
        if (rebindAttempts.get(sessionId)?.exhausted) return 'lost';
        if (rebindWork.has(sessionId) || rebindTimers.has(sessionId))
          return 'reconnecting';
      }
      return sessionId === null || sessionLocations.get(sessionId) === 'device'
        ? (deps.getDeviceConnectionStatus?.() ?? 'idle')
        : 'idle';
    },
    async retryConnection(sessionId, documentId) {
      if (disposed) return;
      if (sessionId === null) {
        if (documentId && capture(documentId).onDevice) return;
        await (deps.retryDeviceConnection?.() ?? deps.connectDevice());
        return;
      }
      const request = forSession(sessionId);
      request.signal?.throwIfAborted();
      // Reopening this same stream retries pending Stop before following progress.
      const cancellation = retryPendingStops(sessionId);
      timelines.retryConnection(sessionId);
      await Promise.all([
        cancellation,
        !request.onDevice && sessionLocations.get(sessionId) === 'device'
          ? (async () => {
              if (!rebindWork.has(sessionId)) rebindAttempts.delete(sessionId);
              reboundConnection.delete(sessionId);
              const device = await (deps.retryDeviceConnection?.() ??
                deps.connectDevice());
              request.signal?.throwIfAborted();
              if (disposed || device.kind !== 'connected') return;
              if (
                connectedDevice &&
                connectedDevice.connectionId !== device.connectionId
              )
                return;
              connectedDevice = device;
              rebindWhenConnected(sessionId, device, 0, request);
            })()
          : Promise.resolve(),
      ]);
    },
    async cancelTurn(turnId) {
      if (!stopRequests.has(turnId)) {
        const request = forTurn(turnId);
        const stop: NonNullable<ReturnType<typeof stopRequests.get>> = {
          sessionId: turnSessions.get(turnId),
          request,
          accepted: false,
        };
        stopRequests.set(turnId, stop);
        const retired = () => {
          if (stopRequests.get(turnId) === stop && retireStop(turnId))
            changedStatus();
        };
        void request.then((captured) => {
          if (stopRequests.get(turnId) !== stop) return;
          if (captured.signal?.aborted) return retired();
          captured.signal?.addEventListener('abort', retired, { once: true });
          stop.release = () =>
            captured.signal?.removeEventListener('abort', retired);
        }, retired);
        changedStatus();
      }
      try {
        return await attemptStop(turnId);
      } catch (error) {
        const code = orpcErrorCode(error);
        if (
          code === 'UNAUTHORIZED' ||
          code === 'FORBIDDEN' ||
          code === 'AGENT_NOT_FOUND' ||
          code === 'AGENT_ACCESS_DENIED' ||
          disposed ||
          !stopRequests.has(turnId)
        ) {
          retireStop(turnId);
          changedStatus();
          throw error;
        }
        // Transport failure is unconfirmed Stop, never a terminal turn or a new prompt.
        return 'requested';
      }
    },
    listUndoableTurns: async (sessionId) => {
      const request = forSession(sessionId);
      const result = await request.api.agent.listUndoableTurns({ sessionId });
      request.signal?.throwIfAborted();
      for (const turnId of result.turnIds)
        if (
          !disposed &&
          (!turnRequests.has(turnId) ||
            turnRequests.get(turnId)?.signal?.aborted) &&
          !turnRecoveries.has(turnId) &&
          !pendingSends.get(sessionId)?.size &&
          !unresolvedSessions.has(sessionId)
        )
          turnRequests.set(turnId, request);
      return result.turnIds;
    },
    undoTurn: async (turnId) => {
      const request = await forTurn(turnId);
      assertMutation(request);
      return request.api.agent.undoTurn({ turnId });
    },
    readAttachment: async ({ sessionId, attachmentId }) => {
      const request = readerRequests.get(sessionId) ?? forSession(sessionId);
      const revision = timelines.getRevision(sessionId);
      const content = await request.api.agent.readAttachment({
        sessionId,
        attachmentId,
      });
      request.signal?.throwIfAborted();
      if (timelines.getRevision(sessionId) !== revision)
        throw new Error('Agent file reader retired.');
      return content;
    },
    readLookImage: async ({ sessionId, assetRef }) => {
      const request = readerRequests.get(sessionId) ?? forSession(sessionId);
      const revision = timelines.getRevision(sessionId);
      const image = await request.api.agent.readLookImage({
        sessionId,
        assetRef,
      });
      request.signal?.throwIfAborted();
      if (timelines.getRevision(sessionId) !== revision)
        throw new Error('Agent image reader retired.');
      return image;
    },
    drafts,
    timelines,
    canvas,
    dispose: () => {
      disposed = true;
      queries.dispose();
      serviceLifetime.abort();
      activeSignal?.removeEventListener('abort', retireOwner);
      retireOwner();
      unsubscribeDevice?.();
      unsubscribeDeviceStatus?.();
      statusListeners.clear();
      for (const timer of rebindTimers.values()) clearTimeout(timer);
      rebindTimers.clear();
      canvas.dispose();
      timelines.dispose();
      eventTransport.dispose();
    },
  };
}
