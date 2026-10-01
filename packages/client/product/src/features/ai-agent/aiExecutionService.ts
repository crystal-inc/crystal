import type {
  AgentAvailabilityDiagnostic,
  AgentModelDiscovery,
  AgentModelSummary,
  CompleteConversationTurnInput,
  ConversationTurnEvent,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
  SendConversationMessageInput,
  SendConversationMessageResult,
  StopAgentNodeInput,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import {
  createLocalAiConnection,
  type LocalAiConnection,
} from './localAiConnection';

type Binding =
  | { kind: 'crystal' }
  | { kind: 'device'; deviceId: string; connectionId: string };

/** Whether this device's local AI is usable now, and the connection the server addresses it by. */
export type AiDeviceConnection =
  | Readonly<{ kind: 'connected'; deviceId: string; connectionId: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: AgentAvailabilityDiagnostic }>;

export const LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC: AgentAvailabilityDiagnostic =
  {
    code: 'agent.device-required',
    message: 'Local AI requires the macOS app.',
  };
export const LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC: AgentAvailabilityDiagnostic =
  {
    code: 'agent.device-disconnected',
    message: 'Local AI is unavailable on this device.',
  };

export interface AiExecutionService {
  connectDevice(): Promise<AiDeviceConnection>;
  discover(): Promise<AgentModelDiscovery>;
  completeTurn(
    input: CompleteConversationTurnInput,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<ConversationTurnEvent>>;
  stopNode(input: StopAgentNodeInput): Promise<boolean>;
  sendMessage(
    input: SendConversationMessageInput,
  ): Promise<SendConversationMessageResult>;
  deleteSession(
    input: DeleteConversationSessionInput,
  ): Promise<DeleteConversationSessionResult>;
  dispose(): Promise<void>;
}

/** One application-lifetime routing owner, independent of the active dropdown. */
export function createAiExecutionService({
  localHost,
  session,
  api,
}: {
  localHost?: () => LocalAiHost | undefined;
  session: BrowserAuthSession;
  api: ApiClient;
}): AiExecutionService {
  let connection: LocalAiConnection | null = null;
  let principalKey: string | null = null;
  let credential: string | null = null;
  let disposed = false;
  let generation = 0;
  let retiring: Promise<void> = Promise.resolve();
  let latestModels: readonly AgentModelSummary[] = [];
  const runs = new Map<string, Binding>();
  const currentPrincipal = () => {
    const snapshot = session.getSnapshot();
    return snapshot.status === 'authenticated'
      ? `${snapshot.principal.userId}:${snapshot.principal.sessionId}`
      : null;
  };
  const retire = (): Promise<void> => {
    generation += 1;
    const old = connection;
    connection = null;
    principalKey = null;
    credential = null;
    latestModels = [];
    runs.clear();
    if (old)
      retiring = retiring.then(() => old.dispose()).catch(() => undefined);
    return retiring;
  };
  const unsubscribe = session.subscribe(() => {
    if (
      principalKey !== null &&
      (currentPrincipal() !== principalKey ||
        session.getSnapshot().status !== 'authenticated' ||
        session.requireRequestAuthorization().credential !== credential)
    )
      void retire();
  });
  async function deviceConnection(): Promise<LocalAiConnection> {
    if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
    const host = localHost?.();
    const key = currentPrincipal();
    if (!host || !key) throw new Error('LOCAL_AI_DEVICE_REQUIRED');
    const currentCredential = session.requireRequestAuthorization().credential;
    if (
      connection &&
      (principalKey !== key || credential !== currentCredential)
    )
      await retire();
    await retiring;
    if (!connection) {
      connection = createLocalAiConnection({ host, session, api });
      principalKey = key;
      credential = currentCredential;
    }
    await connection.start();
    return connection;
  }
  async function findModel(id: string): Promise<AgentModelSummary | null> {
    const cached = latestModels.find((model) => model.id === id);
    if (cached) return cached;
    const found = (await service.discover()).models.find(
      (model) => model.id === id,
    );
    return found ?? null;
  }
  function bindingForRun(runId: string): Binding | null {
    const binding = runs.get(runId) ?? null;
    if (binding?.kind === 'device') {
      const live = connection?.current();
      if (
        live?.connectionId !== binding.connectionId ||
        live.deviceId !== binding.deviceId
      )
        return null;
    }
    return binding;
  }
  const service: AiExecutionService = {
    async connectDevice() {
      if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
      if (!localHost?.())
        return {
          kind: 'unavailable',
          diagnostic: LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
        };
      try {
        const live = (await deviceConnection()).current();
        return live
          ? {
              kind: 'connected',
              deviceId: live.deviceId,
              connectionId: live.connectionId,
            }
          : {
              kind: 'unavailable',
              diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
            };
      } catch {
        return {
          kind: 'unavailable',
          diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
        };
      }
    },
    async discover() {
      if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
      const captured = generation;
      const crystal = await api.ai.listModels();
      if (captured !== generation) throw new Error('AI_SESSION_CHANGED');
      const host = localHost?.();
      if (!host) {
        latestModels = crystal.models;
        return {
          ...crystal,
          diagnostics: [
            ...crystal.diagnostics,
            LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
          ],
        };
      }
      try {
        const device = await service.connectDevice();
        if (device.kind === 'unavailable')
          throw new Error(device.diagnostic.code);
        const local = await host.discover();
        if (captured !== generation) throw new Error('AI_SESSION_CHANGED');
        latestModels = [...local.models, ...crystal.models];
        return {
          models: latestModels,
          diagnostics: [...local.diagnostics, ...crystal.diagnostics],
        };
      } catch {
        if (captured !== generation) throw new Error('AI_SESSION_CHANGED');
        latestModels = crystal.models;
        return {
          ...crystal,
          diagnostics: [
            ...crystal.diagnostics,
            LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
          ],
        };
      }
    },
    async completeTurn(input, signal) {
      const model = await findModel(input.selectedModel);
      if (!model || model.availability !== 'available') {
        return (async function* (): AsyncIterable<ConversationTurnEvent> {
          if (input.continuationReference)
            yield {
              kind: 'continuation-unavailable',
              continuationReference: input.continuationReference,
            };
          else yield { kind: 'unavailable', continuationReference: null };
        })();
      }
      let binding: Binding;
      let source: AsyncIterable<ConversationTurnEvent>;
      if (model.executionLocation === 'device') {
        const live = (await deviceConnection()).current();
        if (!live) throw new Error('LOCAL_AI_DEVICE_DISCONNECTED');
        binding = { kind: 'device', ...live };
        source = await api.localAi.completeConversationTurn(
          {
            ...live,
            turn: {
              ...input,
              documentId: input.documentId ?? input.workspaceId,
            },
          },
          signal ? { signal } : undefined,
        );
      } else {
        binding = { kind: 'crystal' };
        source = await api.ai.completeConversationTurn(
          input,
          signal ? { signal } : undefined,
        );
      }
      return (async function* () {
        for await (const event of source) {
          if (event.kind === 'run.opened') runs.set(event.runId, binding);
          yield event;
          if (event.kind === 'run.terminal') runs.delete(event.runId);
        }
      })();
    },
    async stopNode(input) {
      const binding = bindingForRun(input.runId);
      if (!binding) return false;
      return binding.kind === 'crystal'
        ? api.ai.stopNode(input)
        : api.localAi.stopNode({
            deviceId: binding.deviceId,
            connectionId: binding.connectionId,
            input,
          });
    },
    async sendMessage(input) {
      const binding = bindingForRun(input.runId);
      if (!binding) return { kind: 'not-active' };
      return binding.kind === 'crystal'
        ? api.ai.sendMessage(input)
        : api.localAi.sendMessage({
            deviceId: binding.deviceId,
            connectionId: binding.connectionId,
            input,
          });
    },
    async deleteSession(input) {
      const model = await findModel(input.selectedModel);
      if (!model) return { kind: 'temporarily-unavailable' };
      if (model.executionLocation === 'crystal')
        return api.ai.deleteConversationSession(input);
      const live = connection?.current();
      if (!live) return { kind: 'temporarily-unavailable' };
      return api.localAi.deleteConversationSession({ ...live, input });
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      await retire();
    },
  };
  return service;
}
