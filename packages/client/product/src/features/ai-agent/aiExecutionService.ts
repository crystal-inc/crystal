import {
  MANAGED_PROVIDER_IDENTITIES,
  type ManagedProvider,
} from '@repo/api-contracts';
import type {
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

export interface AiExecutionService {
  discover(
    onProgress?: (discovery: AgentModelDiscovery) => void,
  ): Promise<AgentModelDiscovery>;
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
  let discoveryRevision = 0;
  let discoveryRequest = 0;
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
  async function deviceConnection(): Promise<{
    owner: LocalAiConnection;
  }> {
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
    const owner = connection;
    await owner.start();
    return { owner };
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
    async discover(onProgress) {
      if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
      const captured = generation;
      const request = ++discoveryRequest;
      const assertCurrent = () => {
        if (captured !== generation) throw new Error('AI_SESSION_CHANGED');
        if (request !== discoveryRequest)
          throw new Error('AI_DISCOVERY_CHANGED');
      };
      const crystal = await api.ai.listModels();
      assertCurrent();
      const host = localHost?.();
      if (!host) {
        latestModels = crystal.models;
        return {
          ...crystal,
          diagnostics: [
            ...crystal.diagnostics,
            {
              code: 'agent.device-required',
              message: 'Local AI requires the macOS app.',
            },
          ],
        };
      }
      try {
        const { owner } = await deviceConnection();
        const binding = owner.current();
        const partial = new Map<ManagedProvider, AgentModelDiscovery>();
        // Keep already accepted providers usable while their refresh is pending.
        for (const { id, adapterId } of MANAGED_PROVIDER_IDENTITIES) {
          const models = latestModels.filter(
            (model) => model.deviceModel?.adapterId === adapterId,
          );
          if (models.length) partial.set(id, { models, diagnostics: [] });
        }
        let publication = Promise.resolve();
        const publish = (local: AgentModelDiscovery) => {
          publication = publication.then(async () => {
            assertCurrent();
            if (
              connection !== owner ||
              !binding ||
              owner.current()?.connectionId !== binding.connectionId
            )
              throw new Error('AI_SESSION_CHANGED');
            if (
              !(await api.localAi.updateDiscovery({
                ...binding,
                revision: ++discoveryRevision,
                discovery: local,
              }))
            )
              throw new Error('LOCAL_AI_DISCOVERY_REFUSED');
            assertCurrent();
            latestModels = [...local.models, ...crystal.models];
            onProgress?.({
              models: latestModels,
              diagnostics: [...local.diagnostics, ...crystal.diagnostics],
            });
          });
          return publication;
        };
        const results = await Promise.allSettled(
          MANAGED_PROVIDER_IDENTITIES.map(async ({ id, adapterId }) => {
            const found = await host.discover(undefined, id);
            assertCurrent();
            partial.set(id, {
              ...found,
              models: found.models.filter(
                (model) => model.deviceModel?.adapterId === adapterId,
              ),
            });
            await publish({
              models: [...partial.values()].flatMap(
                (discovery) => discovery.models,
              ),
              diagnostics: [...partial.values()].flatMap(
                (discovery) => discovery.diagnostics,
              ),
            });
          }),
        );
        const failed = results.find((result) => result.status === 'rejected');
        if (failed?.status === 'rejected') throw failed.reason;
        assertCurrent();
        return {
          models: latestModels,
          diagnostics: [...partial.values()]
            .flatMap((discovery) => discovery.diagnostics)
            .concat(crystal.diagnostics),
        };
      } catch {
        assertCurrent();
        latestModels = crystal.models;
        return {
          ...crystal,
          diagnostics: [
            ...crystal.diagnostics,
            {
              code: 'agent.device-disconnected',
              message: 'Local AI is unavailable on this device.',
            },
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
        const { owner } = await deviceConnection();
        const live = owner.current();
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
