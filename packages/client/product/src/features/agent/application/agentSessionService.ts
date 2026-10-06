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
import { uploadAgentAttachments } from './uploadAgentAttachments';
import { createAgentTimelineRegistry, type AgentTimelineRegistry } from './agentTimelineRegistry';

export interface AgentModelCatalog {
  readonly models: readonly AgentSessionModelOption[];
  readonly diagnostics: readonly AgentAvailabilityDiagnostic[];
}

export interface AgentSessionService {
  listModels(): Promise<AgentModelCatalog>;
  listSessions(documentId: string): Promise<readonly AgentSessionSummary[]>;
  createSession(input: Readonly<{ documentId: string; model: AgentSessionModelOption }>): Promise<AgentSessionSummary>;
  sendMessage(input: Readonly<{ documentId: string; sessionId: string; text: string; editorContext: AgentEditorContext; attachments?: readonly AiAttachmentRef[]; attachmentIds?: readonly string[] }>): Promise<Readonly<{ turnId: string }>>;
  cancelTurn(turnId: string): Promise<'requested' | 'already-ended'>;
  listUndoableTurns(sessionId: string): Promise<readonly string[]>;
  undoTurn(turnId: string): Promise<AgentUndoTurnResult>;
  readLookImage(input: Readonly<{ sessionId: string; assetRef: string }>): Promise<AgentLookImage>;
  readonly timelines: AgentTimelineRegistry;
  dispose(): void;
}

export interface AgentSessionServiceDependencies {
  readonly api: Pick<ApiClient, 'agent'>;
  connectDevice(): Promise<AiDeviceConnection>;
  discoverDeviceModels?(): Promise<readonly AgentAvailabilityDiagnostic[]>;
  subscribeDeviceConnected?: (listener: (device: Extract<AiDeviceConnection, { kind: 'connected' }>) => void) => () => void;
  readonly uploadBaseUrl: string;
  getAuthorization(): Promise<RequestAuthorization>;
  readonly upload?: typeof uploadStagedBytes;
  readonly graceMs?: number;
  readonly reconnectDelaysMs?: readonly number[];
  readonly rebindRetryDelayMs?: number;
}

/**
 * The product's one client of the `agent` contract. Sessions are server state (no IndexedDB): this
 * lists, creates and drives them, and owns the live event streams the chat renders.
 */
export function createAgentSessionService(deps: AgentSessionServiceDependencies): AgentSessionService {
  const sessionLocations = new Map<string, AgentSessionSummary['model']['executionLocation']>();
  let disposed = false;
  let connectedDevice: Extract<AiDeviceConnection, { kind: 'connected' }> | null = null;
  const reboundConnection = new Map<string, string>();
  const rebindTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const rebindWhenConnected = (sessionId: string, device: Extract<AiDeviceConnection, { kind: 'connected' }>, waitMs = 0): void => {
    if (reboundConnection.get(sessionId) === device.connectionId) return;
    const old = rebindTimers.get(sessionId);
    if (old !== undefined) clearTimeout(old);
    if (disposed) return;
    const timer = setTimeout(() => {
      rebindTimers.delete(sessionId);
      if (disposed || connectedDevice?.connectionId !== device.connectionId) return;
      void deps.api.agent.rebindSession({ sessionId, device: { deviceId: device.deviceId, connectionId: device.connectionId } })
        .then(() => { reboundConnection.set(sessionId, device.connectionId); })
        .catch((error: unknown) => {
          const code = orpcErrorCode(error);
          if (code !== 'AGENT_NOT_FOUND' && code !== 'AGENT_MODEL_UNAVAILABLE' && code !== 'UNAUTHORIZED' && code !== 'FORBIDDEN')
            rebindWhenConnected(sessionId, device, deps.rebindRetryDelayMs ?? 1_000);
        });
    }, waitMs);
    rebindTimers.set(sessionId, timer);
  };
  const unsubscribeDevice = deps.subscribeDeviceConnected?.((device) => {
    connectedDevice = device;
    for (const [sessionId, location] of sessionLocations)
      if (location === 'device') rebindWhenConnected(sessionId, device);
  });
  const timelines = createAgentTimelineRegistry({
    open: (sessionId) => (sinceSeq, signal) => deps.api.agent.events({ sessionId, sinceSeq }, { signal }),
    ...(deps.graceMs === undefined ? {} : { graceMs: deps.graceMs }),
    ...(deps.reconnectDelaysMs ? { reconnectDelaysMs: deps.reconnectDelaysMs } : {}),
  });
  const crystalOnly = async (diagnostic: AgentAvailabilityDiagnostic): Promise<AgentModelCatalog> => ({
    models: (await deps.api.agent.listModels({})).models,
    diagnostics: [diagnostic],
  });
  return {
    async listModels() {
      const device = await deps.connectDevice();
      if (device.kind === 'unavailable') return crystalOnly(device.diagnostic);
      let diagnostics: readonly AgentAvailabilityDiagnostic[] = [];
      if (deps.discoverDeviceModels) {
        try {
          diagnostics = await deps.discoverDeviceModels();
        } catch {
          diagnostics = [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC];
        }
      }
      try {
        const { models } = await deps.api.agent.listModels({ device: { deviceId: device.deviceId, connectionId: device.connectionId } });
        return { models, diagnostics };
      } catch (error) {
        if (orpcErrorCode(error) !== 'AGENT_MODEL_UNAVAILABLE') throw error;
        return crystalOnly(LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC);
      }
    },
    async listSessions(documentId) {
      const sessions = (await deps.api.agent.listSessions({ documentId })).sessions;
      for (const session of sessions) {
        sessionLocations.set(session.sessionId, session.model.executionLocation);
        if (session.model.executionLocation === 'device' && connectedDevice)
          rebindWhenConnected(session.sessionId, connectedDevice);
      }
      if (sessions.some((session) => session.model.executionLocation === 'device') && !connectedDevice)
        void deps.connectDevice().catch(() => undefined);
      return sessions;
    },
    async createSession({ documentId, model }) {
      let created: AgentSessionSummary;
      if (model.executionLocation === 'crystal') created = await deps.api.agent.createSession({ documentId, model: { kind: 'crystal', modelId: model.id } });
      else {
        const device = await deps.connectDevice();
        if (device.kind === 'unavailable') throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        created = await deps.api.agent.createSession({
          documentId,
          model: { kind: 'device', offeringId: model.id, device: { deviceId: device.deviceId, connectionId: device.connectionId } },
        });
      }
      sessionLocations.set(created.sessionId, created.model.executionLocation);
      return created;
    },
    async sendMessage({ documentId, sessionId, text, editorContext, attachments = [], attachmentIds: existingAttachmentIds = [] }) {
      if (!sessionLocations.has(sessionId)) {
        for (const session of (await deps.api.agent.listSessions({ documentId })).sessions)
          sessionLocations.set(session.sessionId, session.model.executionLocation);
      }
      if (sessionLocations.get(sessionId) === 'device') {
        const device = await deps.connectDevice();
        if (device.kind === 'unavailable') throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        await deps.api.agent.rebindSession({ sessionId, device: { deviceId: device.deviceId, connectionId: device.connectionId } });
        reboundConnection.set(sessionId, device.connectionId);
      }
      if (attachments.length > 0 && existingAttachmentIds.length > 0) throw new Error('AGENT_ATTACHMENTS_AMBIGUOUS');
      const attachmentIds = existingAttachmentIds.length > 0 ? [...existingAttachmentIds] : attachments.length === 0 ? [] : await uploadAgentAttachments({
        sessionId, attachments, gateway: deps.api.agent, baseUrl: deps.uploadBaseUrl,
        getAuthorization: deps.getAuthorization,
        ...(deps.upload ? { upload: deps.upload } : {}),
      });
      const { turnId } = await deps.api.agent.sendMessage({
        sessionId,
        text,
        attachmentIds: [...attachmentIds],
        editorContext: { pageId: editorContext.pageId, selectedIds: [...editorContext.selectedIds] },
      });
      timelines.notePending(sessionId, { turnId, text });
      return { turnId };
    },
    cancelTurn: async (turnId) => (await deps.api.agent.cancelTurn({ turnId })).result,
    listUndoableTurns: async (sessionId) => (await deps.api.agent.listUndoableTurns({ sessionId })).turnIds,
    undoTurn: (turnId) => deps.api.agent.undoTurn({ turnId }),
    readLookImage: ({ sessionId, assetRef }) => deps.api.agent.readLookImage({ sessionId, assetRef }),
    timelines,
    dispose: () => {
      disposed = true;
      unsubscribeDevice?.();
      for (const timer of rebindTimers.values()) clearTimeout(timer);
      rebindTimers.clear();
      timelines.dispose();
    },
  };
}
