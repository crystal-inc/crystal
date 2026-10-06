import { expect, it, vi } from 'vitest';
import type {
  AgentModelSummary,
  ConversationTurnEvent,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';

const local: AgentModelSummary = {
  id: 'device:codex:x',
  displayName: 'Same model',
  executionLocation: 'device',
  availability: 'available',
  continuationFamily: 'device:d:codex-cli',
  deviceModel: {
    adapterId: 'codex-cli',
    runtimeModelId: 'x',
    capabilities: {
      streaming: true,
      tools: true,
      structuredOutput: true,
      vision: false,
    },
  },
};
const crystal: AgentModelSummary = {
  id: 'crystal:vertex:x',
  displayName: 'Same model',
  executionLocation: 'crystal',
  availability: 'available',
  continuationFamily: 'crystal:vertex:v1',
};
const turn = (selectedModel: string) => ({
  conversationId: 'conversation',
  conversationTitle: 'Title',
  workspaceId: 'document',
  canvasTargetId: 'page',
  turnId: 'turn',
  selectedModel,
  continuationReference: null,
  text: 'Hello',
});

it('routes same-named offers separately and keeps live controls bound to the originating connection', async () => {
  const bindPrincipal = vi.fn(async (_value: string | null) => undefined);
  let finishClaude!: () => void;
  const claudeGate = new Promise<void>((resolve) => {
    finishClaude = resolve;
  });
  let firstClaude = true;
  const discover = vi.fn(
    async (_signal?: AbortSignal, provider?: 'codex' | 'claude') => {
      if (provider === 'claude') {
        if (firstClaude) {
          firstClaude = false;
          await claudeGate;
        }
        return { models: [], diagnostics: [] };
      }
      return { models: [local], diagnostics: [] };
    },
  );
  const updateDiscovery = vi.fn(async (_input: { revision: number }) => true);
  const host = {
    bindPrincipal,
    deviceId: async () => 'd',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover,
    onCanvasRequest: () => () => undefined,
  } as unknown as LocalAiHost;
  let credential = 'token';
  const auth = { changed: null as (() => void) | null };
  const session = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'session' },
    }),
    requireRequestAuthorization: () => ({ credential }),
    subscribe: (listener: () => void) => {
      auth.changed = listener;
      return () => {
        auth.changed = null;
      };
    },
  } as unknown as BrowserAuthSession;
  let releaseLocal!: () => void;
  const localGate = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  const localTurn = vi.fn(async (_input: unknown) =>
    (async function* (): AsyncIterable<ConversationTurnEvent> {
      yield { kind: 'run.opened', runId: 'local-run', rootNodeId: 'root' };
      await localGate;
      yield { kind: 'unavailable', continuationReference: null };
    })(),
  );
  const crystalTurn = vi.fn(async () =>
    (async function* (): AsyncIterable<ConversationTurnEvent> {
      yield { kind: 'run.opened', runId: 'crystal-run', rootNodeId: 'root' };
      yield { kind: 'unavailable', continuationReference: null };
    })(),
  );
  const localStop = vi.fn(async () => true);
  const crystalStop = vi.fn(async () => true);
  const api = {
    ai: {
      listModels: async () => ({ models: [crystal], diagnostics: [] }),
      completeConversationTurn: crystalTurn,
      stopNode: crystalStop,
    },
    localAi: {
      updateDiscovery,
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      connect: async (_input: unknown, options: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            kind: 'connected',
            connectionId: 'connection',
            generation: 1,
          };
          await new Promise<void>((resolve) =>
            options.signal.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
        })(),
      completeConversationTurn: localTurn,
      stopNode: localStop,
    },
  } as unknown as ApiClient;
  const service = createAiExecutionService({
    localHost: () => host,
    session,
    api,
  });
  try {
    const progress = vi.fn();
    let complete = false;
    const discovering = service.discover(progress).then((result) => {
      complete = true;
      return result;
    });
    await vi.waitFor(() =>
      expect(progress).toHaveBeenCalledWith(
        expect.objectContaining({ models: [local, crystal] }),
      ),
    );
    expect(complete).toBe(false);
    expect(updateDiscovery).toHaveBeenCalledOnce();
    finishClaude();
    expect(
      (await discovering).models.map((model) => [model.id, model.displayName]),
    ).toEqual([
      [local.id, 'Same model'],
      [crystal.id, 'Same model'],
    ]);
    // Providers are checked independently, once each.
    expect(discover).toHaveBeenCalledTimes(2);
    updateDiscovery.mockResolvedValueOnce(false);
    expect((await service.discover()).models).toEqual([crystal]);
    // Subsequent refreshes still inspect the current provider state.
    expect(discover).toHaveBeenCalledTimes(4);
    await service.discover();
    let finishPublication!: (accepted: boolean) => void;
    updateDiscovery.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          finishPublication = resolve;
        }),
    );
    const delayedPublication = service.discover();
    const delayedRejected = expect(delayedPublication).rejects.toThrow(
      'AI_DISCOVERY_CHANGED',
    );
    await vi.waitFor(() => expect(finishPublication).toBeDefined());
    discover.mockResolvedValueOnce({
      models: [{ ...local, displayName: 'New account model' }],
      diagnostics: [],
    });
    const newest = await service.discover();
    expect(newest.models[0]?.displayName).toBe('New account model');
    finishPublication(true);
    await delayedRejected;
    const revisions = updateDiscovery.mock.calls.map(
      ([input]) => input.revision,
    );
    expect(
      revisions.every(
        (value, index) => index === 0 || value > revisions[index - 1]!,
      ),
    ).toBe(true);
    const localEvents = (await service.completeTurn(turn(local.id)))[
      Symbol.asyncIterator
    ]();
    expect((await localEvents.next()).value).toMatchObject({
      kind: 'run.opened',
      runId: 'local-run',
    });
    expect(await service.stopNode({ runId: 'local-run', nodeId: 'root' })).toBe(
      true,
    );
    expect(localStop).toHaveBeenCalledWith({
      deviceId: 'd',
      connectionId: 'connection',
      input: { runId: 'local-run', nodeId: 'root' },
    });
    const crystalEvents = (await service.completeTurn(turn(crystal.id)))[
      Symbol.asyncIterator
    ]();
    expect((await crystalEvents.next()).value).toMatchObject({
      kind: 'run.opened',
      runId: 'crystal-run',
    });
    expect(
      await service.stopNode({ runId: 'crystal-run', nodeId: 'root' }),
    ).toBe(true);
    expect(crystalStop).toHaveBeenCalledWith({
      runId: 'crystal-run',
      nodeId: 'root',
    });
    expect(localTurn.mock.calls[0]?.[0]).toMatchObject({
      deviceId: 'd',
      connectionId: 'connection',
      turn: { documentId: 'document', selectedModel: local.id },
    });
    expect(crystalTurn).toHaveBeenCalled();
    let finishDiscovery!: (value: {
      models: AgentModelSummary[];
      diagnostics: [];
    }) => void;
    discover.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          finishDiscovery = resolve;
        }),
    );
    const staleDiscovery = service.discover();
    const staleRejected =
      expect(staleDiscovery).rejects.toThrow('AI_SESSION_CHANGED');
    await vi.waitFor(() => expect(finishDiscovery).toBeDefined());
    credential = 'rotated';
    auth.changed?.();
    await vi.waitFor(() => expect(bindPrincipal).toHaveBeenCalledWith(null));
    await service.discover();
    const updatesAfterReplacement = updateDiscovery.mock.calls.length;
    finishDiscovery({ models: [local], diagnostics: [] });
    await staleRejected;
    expect(updateDiscovery.mock.calls).toHaveLength(updatesAfterReplacement);
    expect(await service.stopNode({ runId: 'local-run', nodeId: 'root' })).toBe(
      false,
    );
    releaseLocal();
    await localEvents.return?.();
    await crystalEvents.return?.();
  } finally {
    releaseLocal();
    await service.dispose();
  }
  expect(bindPrincipal).toHaveBeenCalledWith(null);
});
