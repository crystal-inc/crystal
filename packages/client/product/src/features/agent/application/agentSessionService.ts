import {
  createQueryClient,
  type ProductQueryClient,
} from '@/shared/api/queryClient';
import { createAgentMetadataQueries } from '../queries/agentMetadataQueries';
import {
  getWorkspaceDocumentRef,
  getWorkspaceOriginKind,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import { deviceAgentOf } from '@/features/ai-agent/domain/deviceOfferingId';
import { assertDeviceModelEnabled } from '@/features/ai-agent/core/stores/deviceAgentPreferences';
import { createAgentChatNames, type AgentChatNames } from './agentChatNames';
import { createAgentNews, type AgentNews } from './agentNews';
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
import {
  AGENT_MESSAGE_MAX_CHARS,
  hasAtMostCodePoints,
  type AgentAvailabilityDiagnostic,
  type AgentEditorContext,
  type AgentLookImage,
  type AgentSendMessageInput,
  type AgentSessionModelOption,
  type AgentSessionSummary,
} from '@repo/api-contracts';
import {
  LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
  type AiDeviceConnection,
  type AiDeviceConnectionStatus,
} from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import type { AgentUserAnswer } from '@repo/api-contracts';
import {
  createAgentUserRequestsRegistry,
  type AgentUserRequestsSource,
} from './agentUserRequestsRegistry';
import type { LocalAgentClient } from '../local/localAgentClient';
import { defaultAccessMode } from '../domain/agentAccessModes';
import { agentCatalogQueryOptions } from '../queries/agentCatalogQuery';
import type { RequestAuthorization } from '@/features/auth/authSession';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { inspectStream } from './eventStreamIteration';
import { activeAgentTurn, isTerminalPhase } from '../domain/agentTimeline';
import { waitForAgentTurnEnd } from './waitForAgentTurnEnd';
import { countAgentUserMessages } from '../domain/agentOutgoing';
import {
  AttachmentUploadError,
  uploadAgentAttachments,
} from './uploadAgentAttachments';
import {
  createAgentCanvasActivityRegistry,
  type AgentCanvasActivityRegistry,
} from './agentCanvasActivityRegistry';
import {
  createAgentTimelineRegistry,
  type AgentTimelineRegistry,
} from './agentTimelineRegistry';
import {
  createAgentEventTransport,
  sameAgentEventSource,
} from './agentEventTransport';
import {
  createAgentFileStatuses,
  type AgentWorkFile,
} from './agentFileStatuses';
import {
  createAgentWork,
  type AgentBackgroundFiles,
  type AgentWork,
} from './keepAgentWork';

export interface AgentModelCatalog {
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
}

export type AgentChatLaunch = Pick<
  AgentSessionService,
  'createSession' | 'sendMessage'
>;

/** Stop as the user asked for it; the server answers later, through the turn's events. */
export interface AgentStopIntent {
  readonly action: 'cancelTurn' | 'pauseTurn';
  readonly requestedAtMs: number;
}

/**
 * A message shown as sent from the moment it is submitted. It is retired once the
 * server has answered: a new turn becomes a pending turn, a steering message is
 * replaced by the `message.received` the stream folds (`deliveredCount` passes
 * `baselineCount`), and a refused one disappears.
 */
export interface AgentOutgoingMessage {
  readonly localId: string;
  readonly text: string;
  readonly attachmentCount: number;
  /** How many user messages with this text the timeline held when it was sent. */
  readonly baselineCount: number;
  /** The turn the server answered with; set only for a message steering a live turn. */
  readonly turnId?: string;
  /** Stop was pressed before the server answered. */
  readonly stopped?: boolean;
  /** Send now was pressed before the server answered: it is asked for once it has. */
  readonly sendNow?: boolean;
  /** Sent to queue: it never joins a live turn, but waits for it to end and starts its own. */
  readonly startsTurn?: boolean;
}

export interface AgentSessionService {
  readonly queries: ReturnType<typeof createAgentMetadataQueries>;
  /** One original document/request acquisition for session creation and its first send. */
  captureLaunch(documentId: string): AgentChatLaunch;
  /** Capture a foreground document reader before subscribing to existing history. */
  openReader?(documentId: string, sessionId: string, libraryId?: string): void;
  /** The models a new session for this document may pin. */
  listModels(documentId?: string): Promise<AgentModelCatalog>;
  listSessions(
    documentId: string,
    libraryId?: string,
  ): Promise<readonly AgentSessionSummary[]>;
  /** Whether listing this document's chats can use the native journal. */
  listsOnDeviceSessions?(documentId: string): boolean;
  /** Whether this conversation is routed to the helper's local journal. */
  isOnDeviceSession?(sessionId: string): boolean;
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
      model?: AgentSessionModelOption;
      /** Finish this paused turn before sending a replacement in the same chat. */
      replacePausedTurnId?: string;
      editorContext: AgentEditorContext;
      attachments?: readonly AiAttachmentRef[];
      attachmentIds?: readonly string[];
      localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
      fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
      /**
       * Send now; only for a session whose summary has `model.canSendNow`. Queue: never join a
       * live turn, but start the next one once it ends (`agentMessageDelivery`); the server holds
       * it when the session has `model.canQueue`, and this service holds it otherwise.
       */
      delivery?: 'now' | 'queue';
    }>,
  ): Promise<Readonly<{ turnId: string }>>;
  /**
   * Send now: the running turn takes a queued message in at once. A message the server has not
   * answered yet keeps the request and sends it once the server has.
   */
  sendNow?(
    input: Readonly<{ sessionId: string; turnId?: string; messageId?: string }>,
  ): Promise<void>;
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
  pauseTurn?(turnId: string): Promise<'requested' | 'already-ended'>;
  resumeTurn?(turnId: string): Promise<'requested' | 'already-ended'>;
  canPauseTurn?(turnId: string): boolean;
  isStopping(turnId: string): boolean;
  /** When and how Stop was asked for this turn, while the server has not ended it. */
  stopIntent?(turnId: string): AgentStopIntent | undefined;
  /** The message this session sent that the server has not answered yet. */
  getOutgoing?(sessionId: string): AgentOutgoingMessage | undefined;
  /** Stop a message the server has not answered: its turn is cancelled once it has an id. */
  cancelOutgoing?(sessionId: string): void;
  subscribeStatus(listener: () => void): () => void;
  subscribeProjectChanges(documentId: string, listener: () => void): () => void;
  getConnectionStatus(
    sessionId: string | null,
    documentId?: string,
  ): AiDeviceConnectionStatus;
  retryConnection(sessionId: string | null, documentId?: string): Promise<void>;
  readAttachment(
    input: Readonly<{ sessionId: string; attachmentId: string }>,
  ): Promise<import('@repo/api-contracts').AgentAttachmentContent>;
  readLookImage(
    input: Readonly<{ sessionId: string; assetRef: string }>,
  ): Promise<AgentLookImage>;
  readonly drafts: AgentComposerDrafts;
  readonly chatNames: AgentChatNames;
  /** What each chat's status is, and which chat is on screen: seen there, it is no news. */
  readonly chatNews: Pick<AgentNews, 'subscribe' | 'getSnapshot'> & {
    view(sessionId: string): () => void;
  };
  readonly userRequests?: Readonly<
    Pick<ReturnType<typeof createAgentUserRequestsRegistry>, 'getSnapshot'> & {
      subscribe(sessionId: string, listener: () => void): () => void;
      answer(
        sessionId: string,
        requestId: string,
        answer: AgentUserAnswer,
        attachments?: readonly AiAttachmentRef[],
      ): Promise<'answered' | 'gone'>;
    }
  >;
  readonly timelines: AgentTimelineRegistry;
  readonly canvas: AgentCanvasActivityRegistry;
  /** The agent's work in local files, shown or not; absent where no file can be kept open. */
  readonly work?: Pick<AgentWork, 'statuses' | 'stopFile' | 'dispose'>;
  dispose(reason?: unknown): void;
}

export type AgentRequestCapture = {
  /** Origin of the reader, also retained while its chat runs in the background. */
  readonly workspaceDocumentId?: string;
  getAuthorization(): Promise<RequestAuthorization>;
  readonly signal?: AbortSignal;
  /** Exact immutable API/account/resource-link origin; never included in diagnostics. */
  readonly eventScope?: string;
  readonly upload?: typeof uploadStagedBytes;
  readonly uploadBaseUrl?: string;
} &
  /** Local turns use the helper's models, journal and attachments. */
  (
    | {
        readonly onDevice: true;
        readonly api: Pick<LocalAgentClient, 'agent'>;
        readonly userRequests?: AgentUserRequestsSource;
      }
    | { readonly onDevice?: never; readonly api: Pick<ApiClient, 'agent'> }
  );

/** The device agent ignores the device grant; the contract still requires one. */
const ON_DEVICE_GRANT = { deviceId: 'on-device', connectionId: 'on-device' };
export interface AgentSessionServiceDependencies {
  queryClient?: ProductQueryClient;
  waitForDocument?(documentId: string): Promise<void>;
  readonly draftAccountId?: string;
  captureRequest?(documentId?: string, libraryId?: string): AgentRequestCapture;
  /** Native Hosted documents also have a device journal for new CLI chats. */
  captureOnDeviceRequest?(documentId?: string): AgentRequestCapture | undefined;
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
  /** Keeps local files open while an agent works in them out of sight. */
  readonly background?: AgentBackgroundFiles;
  readonly graceMs?: number;
  readonly reconnectDelaysMs?: readonly number[];
  readonly rebindRetryDelayMs?: number;
}

/**
 * The product's one client of the `agent` contract. Sessions live in the server or helper
 * journal. This service keeps their request origins and owns the live event streams.
 */
/**
 * The helper's answer that it cannot pause this turn: no pause procedure (an older helper)
 * or pause refused as unsupported. Anything else is an outage the Stop retries as itself.
 */
function pauseRefused(error: unknown): boolean {
  const code = orpcErrorCode(error);
  return code === 'NOT_FOUND' || code === 'AGENT_INPUT_INVALID';
}

export function createAgentSessionService(
  deps: AgentSessionServiceDependencies,
): AgentSessionService {
  const drafts = createAgentComposerDrafts(deps.draftAccountId);
  const chatNames = createAgentChatNames(deps.draftAccountId);
  const news = createAgentNews(deps.draftAccountId);
  const userRequests = createAgentUserRequestsRegistry();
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
  const readerRequests = new Map<
    string,
    () => AgentRequestCapture | Promise<AgentRequestCapture>
  >();
  const turnRequests = new Map<string, AgentRequestCapture>();
  // Canonical requests owned by this service and retired with their captured account.
  const turnSessions = new Map<string, string>();
  const stopRequests = new Map<
    string,
    {
      sessionId: string | undefined;
      request: Promise<AgentRequestCapture>;
      action: 'cancelTurn' | 'pauseTurn';
      accepted: boolean;
      requestedAtMs: number;
      release?: () => void;
      work?: Promise<'requested' | 'already-ended'>;
    }
  >();
  const statusListeners = new Set<() => void>();
  // At most one per session: the chat sends one message at a time.
  const outgoing = new Map<string, AgentOutgoingMessage>();
  const settleOutgoing = (
    sessionId: string,
    localId: string,
    next: AgentOutgoingMessage | undefined,
  ) => {
    if (outgoing.get(sessionId)?.localId !== localId) return;
    if (next) outgoing.set(sessionId, next);
    else outgoing.delete(sessionId);
    changedStatus();
  };
  const projectListeners = new Set<{
    request: AgentRequestCapture;
    listener(): void;
  }>();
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
      const { result } = await request.api.agent[stop.action]({ turnId }).catch(
        (error: unknown) => {
          // A helper that cannot pause still stops: the Stop becomes a cancel rather
          // than an unconfirmed pause that leaves the agent running.
          if (stop.action !== 'pauseTurn' || !pauseRefused(error)) throw error;
          stop.action = 'cancelTurn';
          return request.api.agent.cancelTurn({ turnId });
        },
      );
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
    userRequests.clear();
    fileWork?.renewRequestWatches();
    readerRequests.clear();
    pendingSends.clear();
    unresolvedSessions.clear();
    turnRecoveries.clear();
    turnRequests.clear();
    turnSessions.clear();
    for (const turnId of stopRequests.keys()) retireStop(turnId);
    changedStatus();
    sessionModels.clear();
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
    alternateSource?: AgentRequestCapture,
  ): AgentRequestCapture => {
    serviceLifetime.signal.throwIfAborted();
    const provenLibrary = documentId
      ? documentScope(documentId, libraryId).libraryId
      : undefined;
    const source =
      alternateSource ??
      deps.captureRequest?.(documentId, provenLibrary) ??
      deps;
    const request: AgentRequestCapture = {
      ...source,
      workspaceDocumentId: documentId,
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
  const captureSources = (documentId?: string, libraryId?: string) => {
    const primary = capture(documentId, libraryId);
    const source = primary.onDevice
      ? undefined
      : deps.captureOnDeviceRequest?.(documentId);
    return {
      primary,
      device: source && capture(documentId, libraryId, source),
    };
  };
  type CapturedSources = ReturnType<typeof captureSources>;
  const pinnedSource = (sources: CapturedSources, sessionId: string) => {
    if (!sources.device) return sources.primary;
    const pinned = sessionRequests.get(sessionId);
    if (
      !pinned ||
      pinned.workspaceDocumentId !== sources.primary.workspaceDocumentId
    )
      return undefined;
    return pinned.onDevice ? sources.device : sources.primary;
  };
  const resolveSessionSource = (
    sources: CapturedSources,
    documentId: string,
    sessionId: string,
    allowHostedRead = false,
  ): AgentRequestCapture | Promise<AgentRequestCapture> =>
    pinnedSource(sources, sessionId) ??
    listCapturedSessions(documentId, sources).then(() => {
      const request = pinnedSource(sources, sessionId);
      if (request) return request;
      // A conversation link can refer to a server chat older than the list limit.
      // Only reading is safe until that server stream confirms the session.
      if (allowHostedRead) return sources.primary;
      throw new Error(
        'Agent session origin is unavailable. Open its document first.',
      );
    });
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
  const requestStop = async (
    turnId: string,
    action: 'cancelTurn' | 'pauseTurn',
  ) => {
    if (!stopRequests.has(turnId)) {
      const request = forTurn(turnId);
      const stop: NonNullable<ReturnType<typeof stopRequests.get>> = {
        sessionId: turnSessions.get(turnId),
        request,
        action,
        accepted: false,
        requestedAtMs: Date.now(),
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
  const sessionModels = new Map<string, AgentSessionSummary['model']>();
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
    for (const [sessionId, { executionLocation: location }] of sessionModels) {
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
      const reader = readerRequests.get(sessionId);
      const pinned = reader ? undefined : forSession(sessionId);
      return async (sinceSeq, signal) => {
        const request = pinned ?? (await reader!());
        await retryPendingStops(sessionId);
        signal.throwIfAborted();
        request.signal?.throwIfAborted();
        const events = await eventTransport.open(
          request,
          sessionId,
          sinceSeq,
          signal,
        );
        return inspectStream(events, (event) => {
          if (disposed || signal.aborted || request.signal?.aborted)
            return false;
          if (!sessionRequests.has(sessionId))
            sessionRequests.set(sessionId, request);
          // Recovered actions inherit this immutable reader, never a later URL/reader.
          if ('turnId' in event && event.turnId)
            rememberRecoveredTurn(sessionId, event.turnId, request, signal);
          if (
            !('kind' in event) &&
            event.turnId &&
            event.sessionPath.length === 0 &&
            [
              'turn.completed',
              'turn.failed',
              'turn.cancelled',
              'turn.paused',
            ].includes(event.payload.kind) &&
            retireStop(event.turnId)
          )
            changedStatus();
          if (
            !('kind' in event) &&
            event.payload.kind === 'tool.completed' &&
            event.payload.name === 'code_project'
          ) {
            for (const entry of projectListeners) {
              if (
                entry.request.workspaceDocumentId ===
                  request.workspaceDocumentId &&
                entry.request.onDevice === request.onDevice &&
                requestLibraries.get(entry.request) ===
                  requestLibraries.get(request) &&
                sameAgentEventSource(entry.request, request)
              )
                entry.listener();
            }
          }
          return true;
        });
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
  const connectedModelChoice = async (
    model: AgentSessionModelOption,
    request: AgentRequestCapture,
  ) => {
    const device = await deps.connectDevice();
    if (device.kind === 'unavailable')
      throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
    assertMutation(request);
    return {
      kind: 'device' as const,
      offeringId: model.id,
      device: { deviceId: device.deviceId, connectionId: device.connectionId },
    };
  };
  const modelChoice = (
    model: AgentSessionModelOption,
    request: AgentRequestCapture,
  ) => {
    if (model.executionLocation === 'crystal')
      return { kind: 'crystal' as const, modelId: model.id };
    if (request.onDevice)
      return {
        kind: 'device' as const,
        offeringId: model.id,
        device: ON_DEVICE_GRANT,
      };
    return connectedModelChoice(model, request);
  };
  const createSession = async (
    { documentId, model }: Parameters<AgentSessionService['createSession']>[0],
    request: AgentRequestCapture,
  ): Promise<AgentSessionSummary> => {
    assertMutation(request);
    assertDeviceModelEnabled(model);
    const choice = modelChoice(model, request);
    const resolvedChoice = choice instanceof Promise ? await choice : choice;
    assertMutation(request);
    assertDeviceModelEnabled(model);
    const created = await request.api.agent.createSession({
      documentId,
      model: resolvedChoice,
    });
    assertMutation(request);
    sessionRequests.set(created.sessionId, request);
    sessionModels.set(created.sessionId, created.model);
    void queries.invalidateSessions(documentId, requestLibraries.get(request));
    return created;
  };

  /** The local file whose agent work this request starts, where such a file can be kept. */
  const workFile = (
    request: AgentRequestCapture,
  ): AgentWorkFile | undefined => {
    const documentId = request.workspaceDocumentId;
    const libraryId = requestLibraries.get(request);
    return documentId &&
      libraryId &&
      request.onDevice &&
      getWorkspaceOriginKind(documentId) === 'local'
      ? { documentId, libraryId }
      : undefined;
  };
  /** The file stays open from here until the turn that `start` begins is over. */
  const keepingFile = <T>(
    request: AgentRequestCapture,
    start: () => Promise<T>,
  ): Promise<T> => {
    const file = workFile(request);
    return fileWork && file ? fileWork.around(file, start) : start();
  };

  const localTurnAccessMode = async (
    model: AgentSessionSummary['model'] | undefined,
  ) => {
    const agentId = model && deviceAgentOf(model);
    if (!agentId) return undefined;
    const client = queries.client;
    const options = agentCatalogQueryOptions();
    const catalog =
      client.getQueryData(options.queryKey) ??
      (options.enabled
        ? await client
            .ensureQueryData({ ...options, retry: false })
            .catch(() => undefined)
        : undefined);
    const entry = catalog?.agents.find(({ id }) => id === agentId);
    return entry ? (defaultAccessMode(entry) ?? undefined) : undefined;
  };

  const sendMessage = async (
    {
      documentId,
      sessionId,
      text,
      model,
      replacePausedTurnId,
      editorContext,
      attachments = [],
      attachmentIds: existingAttachmentIds = [],
      localFiles: existingLocalFiles = [],
      fileMentions: existingFileMentions = [],
      delivery,
    }: Parameters<AgentSessionService['sendMessage']>[0],
    request: AgentRequestCapture,
    localId?: string,
  ) => {
    assertMutation(request);
    if (!hasAtMostCodePoints(text.trim(), AGENT_MESSAGE_MAX_CHARS))
      throw new Error('AGENT_DRAFT_TOO_LONG');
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
      readerRequests.set(sessionId, () => request);
      await retryPendingStops(sessionId);
      assertMutation(request);
      let replaceTurnId = replacePausedTurnId;
      if (!sessionModels.has(sessionId)) {
        for (const session of (
          await request.api.agent.listSessions({ documentId })
        ).sessions)
          sessionModels.set(session.sessionId, session.model);
        assertMutation(request);
      }
      const queued = delivery === 'queue';
      const serverQueues =
        queued && sessionModels.get(sessionId)?.canQueue === true;
      const stopped = activeAgentTurn(
        timelines.getSnapshot(sessionId).timeline,
      );
      if (
        !replaceTurnId &&
        stopped &&
        (stopRequests.has(stopped.turnId) || (queued && !serverQueues))
      ) {
        // The chat already reads this turn as stopped. A message sent into it
        // before the server ends it would steer a turn that is about to go.
        // A queued message waits here too when the server cannot hold it: it
        // must not join the live turn, so it starts the next one instead.
        const end = await waitForAgentTurnEnd(
          timelines,
          sessionId,
          stopped.turnId,
          {
            signal: request.signal
              ? AbortSignal.any([request.signal, serviceLifetime.signal])
              : serviceLifetime.signal,
            stopOnConnectionLost: true,
            orPaused: true,
          },
        );
        assertMutation(request);
        if (end.kind === 'stream-closed')
          throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        if (end.kind === 'paused') replaceTurnId = end.turn.turnId;
      }
      const current = timelines.getSnapshot(sessionId);
      // A live or locally accepted turn keeps its stream and accumulated deltas.
      // Idle sends still renew the reader's captured origin for a new turn.
      if (
        current.connection === 'closed' ||
        (activeAgentTurn(current.timeline) === null &&
          current.pending.length === 0)
      )
        timelines.reset(sessionId);
      const ensureAgentEnabled = () =>
        assertDeviceModelEnabled(model ?? sessionModels.get(sessionId));
      ensureAgentEnabled();
      let deviceId: string | undefined;
      const localDevice = request.onDevice ? deps.localDevice?.() : undefined;
      if (
        localDevice &&
        attachments.some(
          (attachment) => attachment.path && attachment.kind !== 'link',
        )
      ) {
        deviceId = await localDevice.deviceId();
        assertMutation(request);
      }
      if (
        !request.onDevice &&
        sessionModels.get(sessionId)?.executionLocation === 'device'
      ) {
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
      const usesDeviceFiles =
        request.onDevice ||
        sessionModels.get(sessionId)?.executionLocation === 'device';
      const register = deviceId
        ? request.onDevice
          ? localDevice?.localFile?.bind(localDevice)
          : deps.localFiles?.()
        : undefined;
      const localPaths = new Map<string, string>();
      for (const attachment of attachments) {
        // Without path registration, only the on-device helper can stage a file.
        const canStageOnDevice =
          request.onDevice && request.upload && attachment.kind !== 'folder';
        if (
          !usesDeviceFiles ||
          !attachment.path ||
          attachment.kind === 'link' ||
          (!register && canStageOnDevice)
        ) {
          remote.push(attachment);
          continue;
        }
        if (!deviceId || !register)
          throw new AttachmentUploadError('unreadable', attachment.name);
        const file = await register({
          action: 'register',
          path: attachment.path,
          kind: attachment.kind === 'folder' ? 'directory' : 'file',
        }).catch((cause) => {
          assertMutation(request);
          throw new AttachmentUploadError('unreadable', attachment.name, {
            cause,
          });
        });
        assertMutation(request);
        if (
          !file ||
          file.deviceId !== deviceId ||
          (attachment.kind === 'folder') !==
            (file.mediaType === 'inode/directory')
        )
          throw new AttachmentUploadError('unreadable', attachment.name);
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
      const uploadedIds =
        remote.length === 0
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
      const attachmentIds = [...existingAttachmentIds, ...uploadedIds];
      const fileMentions: import('@repo/api-contracts').AgentFileMention[] =
        attachments.length
          ? attachments.map((attachment, index) => {
              const path = localPaths.get(attachment.id);
              const attachmentId = uploadedIds[remote.indexOf(attachment)];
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
      const choice = model ? await modelChoice(model, request) : undefined;
      assertMutation(request);
      ensureAgentEnabled();
      if (replaceTurnId) {
        const current = timelines.getSnapshot(sessionId);
        if (current.connection === 'lost' || current.connection === 'closed')
          throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        const paused = activeAgentTurn(current.timeline);
        if (paused?.turnId !== replaceTurnId || paused.phase !== 'paused')
          throw new Error('AGENT_TURN_ACTIVE');
        const signal = request.signal
          ? AbortSignal.any([request.signal, serviceLifetime.signal])
          : serviceLifetime.signal;
        const result = await request.api.agent.cancelTurn({
          turnId: replaceTurnId,
        });
        assertMutation(request);
        if (result.result !== 'requested') throw new Error('AGENT_TURN_ACTIVE');
        const end = await waitForAgentTurnEnd(
          timelines,
          sessionId,
          replaceTurnId,
          { signal, stopOnConnectionLost: true },
        );
        if (end.kind !== 'ended')
          throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        if (end.turn.phase !== 'cancelled')
          throw new Error('AGENT_TURN_ACTIVE');
        assertMutation(request);
      }
      const sendNowFirst =
        delivery === 'now' ||
        (localId !== undefined &&
          outgoing.get(sessionId)?.localId === localId &&
          outgoing.get(sessionId)?.sendNow === true);
      const message: AgentSendMessageInput = {
        sessionId,
        text,
        ...(serverQueues
          ? { delivery: 'queue' as const }
          : sendNowFirst
            ? { delivery: 'now' as const }
            : {}),
        ...(choice ? { model: choice } : {}),
        attachmentIds: [...attachmentIds],
        ...(fileMentions.length ? { fileMentions } : {}),
        ...(localFiles.length ? { localFiles } : {}),
        editorContext: {
          ...editorContext,
          selectedIds: [...editorContext.selectedIds],
        },
      };
      const accessMode = request.onDevice
        ? await localTurnAccessMode(model ?? sessionModels.get(sessionId))
        : undefined;
      assertMutation(request);
      ensureAgentEnabled();
      const { turnId } =
        request.onDevice && accessMode !== undefined
          ? await request.api.agent.sendMessage(message, {
              context: { accessMode },
            })
          : await request.api.agent.sendMessage(message);
      if (request.onDevice && model)
        sessionModels.set(sessionId, {
          ...sessionModels.get(sessionId),
          id: model.id,
          executionLocation: model.executionLocation,
        });
      const snapshot = timelines.getSnapshot(sessionId);
      const knownTurn =
        turnRequests.has(turnId) ||
        snapshot.timeline.turns.some((turn) => turn.turnId === turnId) ||
        snapshot.pending.some((turn) => turn.turnId === turnId);
      if (!turnRequests.has(turnId)) turnRequests.set(turnId, request);
      turnSessions.set(turnId, sessionId);
      news.follow(sessionId, turnId);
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
      const sent = localId ? outgoing.get(sessionId) : undefined;
      if (localId && sent && sent.localId === localId) {
        // A new turn is now pending; a steering message waits for its echo.
        settleOutgoing(
          sessionId,
          localId,
          knownTurn ? { ...sent, turnId } : undefined,
        );
        if (sent.stopped)
          void requestStop(turnId, 'cancelTurn').catch(() => undefined);
        // Send now pressed while the message was on its way.
        else if (knownTurn && !sendNowFirst && outgoing.get(sessionId)?.sendNow)
          void request.api.agent.sendNow({ turnId }).catch(() => undefined);
      }
      void queries.invalidateSessions(
        documentId,
        requestLibraries.get(request),
      );
      return { turnId };
    } finally {
      if (!successful && !request.signal?.aborted)
        unresolvedSessions.add(sessionId);
      if (!successful && localId) settleOutgoing(sessionId, localId, undefined);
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
    const { primary, device: native } = captureSources(documentId);
    const request = native ?? primary;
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

  const requestSignal = (request: AgentRequestCapture, signal: AbortSignal) =>
    request.signal ? AbortSignal.any([signal, request.signal]) : signal;

  const listSessionSource = async (
    documentId: string,
    request: AgentRequestCapture,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    const { sessions } = await request.api.agent.listSessions(
      { documentId },
      { signal },
    );
    signal.throwIfAborted();
    for (const session of sessions) {
      if (
        !sessionRequests.has(session.sessionId) ||
        sessionRequests.get(session.sessionId)?.signal?.aborted
      )
        sessionRequests.set(session.sessionId, request);
      sessionModels.set(session.sessionId, session.model);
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
  };

  const listCapturedSessions = async (
    documentId: string,
    { primary, device }: CapturedSources,
    signal = serviceLifetime.signal,
  ) => {
    const ownerSignal = requestSignal(primary, signal);
    ownerSignal.throwIfAborted();
    if (!device) return listSessionSource(documentId, primary, ownerSignal);
    // A stalled helper startup may not observe the RPC signal until it binds.
    // Bound the wait for its journal so older server chats can still appear.
    const localSignal = requestSignal(
      device,
      AbortSignal.any([ownerSignal, AbortSignal.timeout(3_000)]),
    );
    const deviceHistory = new Promise<readonly AgentSessionSummary[]>(
      (resolve, reject) => {
        if (localSignal.aborted) return reject(localSignal.reason);
        const abort = () => reject(localSignal.reason);
        localSignal.addEventListener('abort', abort, { once: true });
        void listSessionSource(documentId, device, localSignal)
          .then(resolve, reject)
          .finally(() => localSignal.removeEventListener('abort', abort));
      },
    );
    const [server, local] = await Promise.allSettled([
      listSessionSource(documentId, primary, ownerSignal),
      deviceHistory,
    ]);
    ownerSignal.throwIfAborted();
    if (server.status === 'rejected') {
      if (local.status === 'rejected') throw server.reason;
      return local.value;
    }
    if (local.status === 'rejected') return server.value;
    return [...server.value, ...local.value].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  };
  async function readSessions(
    documentId: string,
    signal: AbortSignal,
    libraryId?: string,
  ) {
    const sources = captureSources(documentId, libraryId);
    if (!sources.device) await deps.waitForDocument?.(documentId);
    const sessions = await listCapturedSessions(documentId, sources, signal);
    if (signal.aborted) return sessions;
    news.noteChats(sessions);
    const file = workFile(sources.primary);
    if (file) fileWork?.noteChats(file, sessions);
    return sessions;
  }

  const listSessions = async (documentId: string, libraryId?: string) => {
    const request = capture(documentId, libraryId);
    return queries.sessions(documentId, requestLibraries.get(request));
  };
  const listsOnDeviceSessions = (documentId: string) => {
    const origin = getWorkspaceOriginKind(documentId);
    return (
      origin === 'local' ||
      (origin === 'hosted' && !!deps.captureOnDeviceRequest)
    );
  };
  const modelSource = (
    { primary, device }: CapturedSources,
    model: AgentSessionModelOption,
  ) => (model.executionLocation === 'device' && device ? device : primary);

  async function readModels(
    querySignal: AbortSignal,
    documentId?: string,
    libraryId?: string,
  ): Promise<AgentModelCatalog> {
    const { primary: request, device: local } = captureSources(
      documentId,
      libraryId,
    );
    const signal = requestSignal(request, querySignal);
    signal.throwIfAborted();
    if (local) {
      const localSignal = requestSignal(local, signal);
      const [native, hosted] = await Promise.allSettled([
        local.api.agent
          .listModels({}, { signal: localSignal })
          .then((result) => {
            localSignal.throwIfAborted();
            return result;
          }),
        request.api.agent.listModels({}, { signal }),
      ]);
      signal.throwIfAborted();
      if (native.status === 'rejected' && hosted.status === 'rejected')
        throw hosted.reason;
      return {
        models: [
          ...(hosted.status === 'fulfilled'
            ? hosted.value.models.filter(
                (model) => model.executionLocation === 'crystal',
              )
            : []),
          ...(native.status === 'fulfilled'
            ? native.value.models.filter(
                (model) => model.executionLocation === 'device',
              )
            : []),
        ],
        diagnostics:
          native.status === 'rejected'
            ? [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC]
            : [],
      };
    }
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
  const subscribeUserRequests = (sessionId: string, listener: () => void) => {
    const request = sessionRequests.get(sessionId);
    if (!request?.onDevice || !request.userRequests || request.signal?.aborted)
      return () => {};
    const unsubscribe = userRequests.subscribe(
      sessionId,
      request.userRequests,
      listener,
    );
    const retire = () => {
      unsubscribe();
      listener();
    };
    request.signal?.addEventListener('abort', retire, { once: true });
    return () => {
      request.signal?.removeEventListener('abort', retire);
      unsubscribe();
    };
  };
  const fileWork =
    deps.background && deps.draftAccountId !== undefined
      ? createAgentWork({
          ...deps.background,
          statuses: createAgentFileStatuses(deps.draftAccountId),
          watchChats: ({ documentId, libraryId }) =>
            queries.observeSessions(
              documentId,
              () => {},
              () => true,
              libraryId,
            ),
          refreshChats: ({ documentId, libraryId }) =>
            queries.invalidateSessions(documentId, libraryId),
          news,
          watchRequests(sessionId, listener) {
            const note = () =>
              news.noteQuestions(
                sessionId,
                userRequests
                  .getSnapshot(sessionId)
                  .map(({ requestId }) => requestId),
              );
            const unsubscribe = subscribeUserRequests(sessionId, () => {
              note();
              listener();
            });
            note();
            return () => {
              unsubscribe();
              news.noteQuestions(sessionId, []);
            };
          },
          hasRequest: (sessionId) =>
            userRequests.getSnapshot(sessionId).length > 0,
          // Asked of the helper itself: a Stop turns a refused pause into a cancel.
          async pauseTurn(sessionId, turnId) {
            await forSession(sessionId).api.agent.pauseTurn({ turnId });
          },
          async cancelTurn(sessionId, turnId) {
            await forSession(sessionId).api.agent.cancelTurn({ turnId });
          },
        })
      : undefined;
  fileWork?.resume();
  return {
    captureLaunch(documentId) {
      const doc = getCurrentDoc();
      if (!doc || doc.id !== documentId) throw new WorkspaceEditDeniedError();
      assertWorkspaceCanEdit(doc);
      const sources = captureSources(documentId);
      const assertOriginal = (id: string, request: AgentRequestCapture) => {
        if (id !== documentId) throw new WorkspaceEditDeniedError();
        assertWorkspaceCanEdit(doc);
        assertMutation(request);
      };
      return {
        createSession(input) {
          const request = modelSource(sources, input.model);
          assertOriginal(input.documentId, request);
          return createSession(input, request);
        },
        sendMessage(input) {
          const request = pinnedSource(sources, input.sessionId);
          if (!request) throw new Error('Agent launch has no session origin.');
          assertOriginal(input.documentId, request);
          return keepingFile(request, () => sendMessage(input, request));
        },
      };
    },
    openReader(documentId, sessionId, libraryId) {
      const sources = captureSources(documentId, libraryId);
      unresolvedSessions.delete(sessionId);
      for (const [turnId, recovery] of turnRecoveries)
        if (recovery.sessionId === sessionId) turnRecoveries.delete(turnId);
      const pinned = pinnedSource(sources, sessionId);
      if (
        pinned &&
        (!sessionRequests.has(sessionId) ||
          sessionRequests.get(sessionId)?.signal?.aborted)
      )
        sessionRequests.set(sessionId, pinned);
      readerRequests.set(sessionId, () =>
        resolveSessionSource(sources, documentId, sessionId, true),
      );
      timelines.reset(sessionId);
    },
    queries,
    async listModels(documentId) {
      const request = capture(documentId);
      return queries.models(
        documentId,
        requestLibraries.get(request),
        request.onDevice,
      );
    },
    listSessions,
    listsOnDeviceSessions,
    isOnDeviceSession: (sessionId) =>
      sessionRequests.get(sessionId)?.onDevice === true,
    attachmentsAvailable: (documentId) =>
      deps.attachmentsAvailable?.(documentId) ?? true,
    async createSession(input) {
      return createSession(
        input,
        modelSource(captureSources(input.documentId), input.model),
      );
    },
    async sendMessage(input) {
      // Shown as sent at once; everything below may wait on the network.
      const localId = crypto.randomUUID();
      outgoing.set(input.sessionId, {
        localId,
        ...(input.delivery === 'queue' ? { startsTurn: true } : {}),
        text: input.text,
        attachmentCount:
          (input.attachments?.length ?? 0) ||
          (input.attachmentIds?.length ?? 0),
        baselineCount: countAgentUserMessages(
          timelines.getSnapshot(input.sessionId).timeline,
          input.text,
        ),
      });
      changedStatus();
      try {
        const sources = captureSources(input.documentId);
        return await keepingFile(sources.primary, async () => {
          const request = await resolveSessionSource(
            sources,
            input.documentId,
            input.sessionId,
          );
          return sendMessage(input, request, localId);
        });
      } catch (error) {
        settleOutgoing(input.sessionId, localId, undefined);
        throw error;
      }
    },
    async sendNow({ sessionId, turnId, messageId }) {
      const sent = outgoing.get(sessionId);
      if (sent && !sent.turnId && !sent.stopped && !sent.sendNow) {
        outgoing.set(sessionId, { ...sent, sendNow: true });
        changedStatus();
      }
      // Answered but not echoed yet: the server already holds it in this turn.
      const target = turnId ?? sent?.turnId;
      if (!target) return;
      const request = await forTurn(target);
      assertMutation(request);
      await request.api.agent.sendNow({
        turnId: target,
        ...(turnId && messageId ? { messageId } : {}),
      });
    },
    getOutgoing: (sessionId) => outgoing.get(sessionId),
    cancelOutgoing(sessionId) {
      const sent = outgoing.get(sessionId);
      if (!sent || sent.stopped) return;
      outgoing.set(sessionId, { ...sent, stopped: true });
      changedStatus();
    },
    stopIntent(turnId) {
      const stop = stopRequests.get(turnId);
      return stop && { action: stop.action, requestedAtMs: stop.requestedAtMs };
    },
    registerPickedFile: ({ documentId, path }) =>
      accessLocalFile({ documentId, reference: { path } }, 'register'),
    readLocalFile: (input) => accessLocalFile(input, 'resolve'),
    openLocalFile: async (input) => {
      await accessLocalFile(input, 'open');
    },
    canPauseTurn: (turnId) => turnRequests.get(turnId)?.onDevice === true,
    isStopping: (turnId) => stopRequests.has(turnId),
    subscribeProjectChanges(documentId, listener) {
      const { primary, device } = captureSources(documentId);
      const hosted = { request: primary, listener };
      const local = device && { request: device, listener };
      projectListeners.add(hosted);
      if (local) projectListeners.add(local);
      return () => {
        projectListeners.delete(hosted);
        if (local) projectListeners.delete(local);
      };
    },
    subscribeStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    getConnectionStatus(sessionId, documentId) {
      if (
        (sessionId !== null && sessionRequests.get(sessionId)?.onDevice) ||
        (documentId &&
          (getWorkspaceOriginKind(documentId) === 'local' ||
            (sessionId === null && listsOnDeviceSessions(documentId))))
      )
        return 'idle';
      if (
        sessionId !== null &&
        sessionModels.get(sessionId)?.executionLocation === 'device'
      ) {
        if (rebindAttempts.get(sessionId)?.exhausted) return 'lost';
        if (rebindWork.has(sessionId) || rebindTimers.has(sessionId))
          return 'reconnecting';
      }
      return sessionId === null ||
        sessionModels.get(sessionId)?.executionLocation === 'device'
        ? (deps.getDeviceConnectionStatus?.() ?? 'idle')
        : 'idle';
    },
    async retryConnection(sessionId, documentId) {
      if (disposed) return;
      if (sessionId === null) {
        if (documentId) {
          const { primary, device } = captureSources(documentId);
          if (primary.onDevice || device) return;
        }
        await (deps.retryDeviceConnection?.() ?? deps.connectDevice());
        return;
      }
      const request = await (readerRequests.get(sessionId)?.() ??
        forSession(sessionId));
      request.signal?.throwIfAborted();
      // Reopening this same stream retries pending Stop before following progress.
      const cancellation = retryPendingStops(sessionId);
      timelines.retryConnection(sessionId);
      await Promise.all([
        cancellation,
        !request.onDevice &&
        sessionModels.get(sessionId)?.executionLocation === 'device'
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
    cancelTurn: (turnId) => requestStop(turnId, 'cancelTurn'),
    pauseTurn: (turnId) => requestStop(turnId, 'pauseTurn'),
    async resumeTurn(turnId) {
      const request = await forTurn(turnId);
      return keepingFile(request, async () => {
        assertMutation(request);
        const { result } = await request.api.agent.resumeTurn({ turnId });
        request.signal?.throwIfAborted();
        return result;
      });
    },
    readAttachment: async ({ sessionId, attachmentId }) => {
      const revision = timelines.getRevision(sessionId);
      const request = await (readerRequests.get(sessionId)?.() ??
        forSession(sessionId));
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
      const revision = timelines.getRevision(sessionId);
      const request = await (readerRequests.get(sessionId)?.() ??
        forSession(sessionId));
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
    chatNames,
    chatNews: {
      subscribe: news.subscribe,
      getSnapshot: news.getSnapshot,
      view: (sessionId) =>
        news.view(sessionId, () => {
          const turn = timelines.getSnapshot(sessionId).timeline.turns.at(-1);
          return turn && isTerminalPhase(turn.phase) ? turn.turnId : undefined;
        }),
    },
    userRequests: {
      getSnapshot: userRequests.getSnapshot,
      async answer(sessionId, requestId, answer, attachments) {
        const pending = userRequests
          .getSnapshot(sessionId)
          .find((entry) => entry.requestId === requestId);
        if (!pending) return 'gone';
        if (!attachments?.length) return userRequests.answer(requestId, answer);
        const request = sessionRequests.get(sessionId);
        if (
          !request?.onDevice ||
          answer.kind !== 'text' ||
          pending.request.kind !== 'question'
        )
          return 'gone';
        assertMutation(request);
        const attachmentIds = await uploadAgentAttachments({
          sessionId,
          attachments,
          gateway: request.api.agent,
          baseUrl: request.uploadBaseUrl ?? deps.uploadBaseUrl,
          getAuthorization: request.getAuthorization,
          ...(request.upload ? { upload: request.upload } : {}),
          signal: requestSignal(request, serviceLifetime.signal),
          assertActive: () => assertMutation(request),
        });
        return userRequests.answer(requestId, answer, attachmentIds);
      },
      subscribe: subscribeUserRequests,
    },
    timelines,
    canvas,
    ...(fileWork ? { work: fileWork } : {}),
    dispose: (reason = new Error('Agent session service is disposed')) => {
      disposed = true;
      // First: what follows ends the chats' streams, which says nothing about the work.
      void fileWork?.dispose();
      serviceLifetime.abort(reason);
      queries.dispose();
      userRequests.dispose();
      activeSignal?.removeEventListener('abort', retireOwner);
      retireOwner();
      unsubscribeDevice?.();
      unsubscribeDeviceStatus?.();
      statusListeners.clear();
      projectListeners.clear();
      for (const timer of rebindTimers.values()) clearTimeout(timer);
      rebindTimers.clear();
      canvas.dispose();
      timelines.dispose();
      eventTransport.dispose();
    },
  };
}
