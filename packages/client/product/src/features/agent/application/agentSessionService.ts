import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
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

export interface AgentModelCatalog {
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
}

export type AgentChatLaunch = Pick<
  AgentSessionService,
  'createSession' | 'sendMessage'
>;

export interface AgentSessionService {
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
  captureRequest?(documentId?: string, libraryId?: string): AgentRequestCapture;
  /** Whether this document's agent accepts attachments; absent: always. */
  attachmentsAvailable?(documentId: string): boolean;
  readonly api: Pick<ApiClient, 'agent'>;
  connectDevice(): Promise<AiDeviceConnection>;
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
  const serviceLifetime = new AbortController();
  const mutationGuards = new WeakMap<AgentRequestCapture, () => void>();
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
  let activeSignal: AbortSignal | undefined;
  const clearCaptured = () => {
    sessionRequests.clear();
    readerRequests.clear();
    pendingSends.clear();
    unresolvedSessions.clear();
    turnRecoveries.clear();
    turnRequests.clear();
    sessionLocations.clear();
    reboundConnection.clear();
    for (const timer of rebindTimers.values()) clearTimeout(timer);
    rebindTimers.clear();
    timelines.dispose();
  };
  const retireOwner = () => {
    drafts.clear();
    clearCaptured();
  };
  const capture = (
    documentId?: string,
    libraryId?: string,
  ): AgentRequestCapture => {
    const activeDoc = getCurrentDoc();
    const ref =
      activeDoc && activeDoc.id === documentId
        ? getWorkspaceDocumentRef(activeDoc)
        : undefined;
    const provenLibrary =
      libraryId ??
      (ref?.origin.kind === 'local' ? ref.origin.libraryId : undefined);
    const source = deps.captureRequest?.(documentId, provenLibrary) ?? deps;
    const request: AgentRequestCapture = {
      ...source,
      getAuthorization: () => source.getAuthorization(),
    };
    const doc = getCurrentDoc();
    const authority =
      doc && doc.id === documentId ? getWorkspaceEditAuthority(doc) : undefined;
    if (authority) mutationGuards.set(request, authority.assertCanEdit);
    request.signal?.throwIfAborted();
    if (!request.onDevice && request.signal !== activeSignal) {
      activeSignal?.removeEventListener('abort', retireOwner);
      if (activeSignal) drafts.clear();
      clearCaptured();
      activeSignal = request.signal;
      activeSignal?.addEventListener('abort', retireOwner, { once: true });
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
  const reboundConnection = new Map<string, string>();
  const rebindTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const rebindWhenConnected = (
    sessionId: string,
    device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    waitMs = 0,
    request = forSession(sessionId),
  ): void => {
    if (reboundConnection.get(sessionId) === device.connectionId) return;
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
      void request.api.agent
        .rebindSession({
          sessionId,
          device: {
            deviceId: device.deviceId,
            connectionId: device.connectionId,
          },
        })
        .then(() => {
          reboundConnection.set(sessionId, device.connectionId);
        })
        .catch((error: unknown) => {
          const code = orpcErrorCode(error);
          if (
            code !== 'AGENT_NOT_FOUND' &&
            code !== 'AGENT_MODEL_UNAVAILABLE' &&
            code !== 'UNAUTHORIZED' &&
            code !== 'FORBIDDEN'
          )
            rebindWhenConnected(
              sessionId,
              device,
              deps.rebindRetryDelayMs ?? 1_000,
              request,
            );
        });
    }, waitMs);
    rebindTimers.set(sessionId, timer);
  };
  const unsubscribeDevice = deps.subscribeDeviceConnected?.((device) => {
    connectedDevice = device;
    for (const [sessionId, location] of sessionLocations)
      if (location === 'device' && !sessionRequests.get(sessionId)?.onDevice)
        rebindWhenConnected(sessionId, device);
  });
  const timelines = createAgentTimelineRegistry({
    open: (sessionId) => {
      const request = readerRequests.get(sessionId) ?? forSession(sessionId);
      return async (sinceSeq, signal) => {
        const events = await request.api.agent.events(
          { sessionId, sinceSeq },
          { signal },
        );
        return (async function* () {
          for await (const event of events) {
            if (disposed || signal.aborted || request.signal?.aborted) return;
            // Recovered actions inherit this immutable reader, never a later URL/reader.
            if ('turnId' in event && event.turnId)
              rememberRecoveredTurn(sessionId, event.turnId, request, signal);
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
    listSessions: (documentId) => listSessions(documentId),
  });
  const crystalOnly = async (
    diagnostic: AgentAvailabilityDiagnostic,
    request: AgentRequestCapture,
  ): Promise<AgentModelCatalog> => ({
    models: (await request.api.agent.listModels({})).models,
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
        reboundConnection.set(sessionId, device.connectionId);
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

  const listSessions = async (documentId: string, libraryId?: string) => {
    const request = capture(documentId, libraryId);
    const sessions = (await request.api.agent.listSessions({ documentId }))
      .sessions;
    request.signal?.throwIfAborted();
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
  };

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
    async listModels(documentId) {
      const request = capture(documentId);
      if (request.onDevice)
        return {
          models: (await request.api.agent.listModels({})).models,
          diagnostics: [],
        };
      const device = await deps.connectDevice();
      if (device.kind === 'unavailable')
        return crystalOnly(device.diagnostic, request);
      let diagnostics: readonly AgentAvailabilityDiagnostic[] = [];
      if (deps.discoverDeviceModels) {
        try {
          diagnostics = await deps.discoverDeviceModels();
        } catch {
          diagnostics = [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC];
        }
      }
      try {
        const { models } = await request.api.agent.listModels({
          device: {
            deviceId: device.deviceId,
            connectionId: device.connectionId,
          },
        });
        return { models, diagnostics };
      } catch (error) {
        if (orpcErrorCode(error) !== 'AGENT_MODEL_UNAVAILABLE') throw error;
        return crystalOnly(LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC, request);
      }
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
    cancelTurn: async (turnId) =>
      (await (await forTurn(turnId)).api.agent.cancelTurn({ turnId })).result,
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
      serviceLifetime.abort();
      activeSignal?.removeEventListener('abort', retireOwner);
      retireOwner();
      unsubscribeDevice?.();
      for (const timer of rebindTimers.values()) clearTimeout(timer);
      rebindTimers.clear();
      canvas.dispose();
      timelines.dispose();
    },
  };
}
