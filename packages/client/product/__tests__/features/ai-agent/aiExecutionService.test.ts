import { describe, expect, it, vi } from 'vitest';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { LocalAiHost } from '@/platform';
import type {
  AgentModelDiscovery,
  AgentModelSummary,
} from '@repo/api-contracts';

const session = {
  getSnapshot: () => ({
    status: 'authenticated',
    principal: { userId: 'u1', sessionId: 's1' },
  }),
  subscribe: () => () => undefined,
} as unknown as BrowserAuthSession;

describe('AiExecutionService (agent era)', () => {
  it('reports the device as required where the host has no local AI', async () => {
    const service = createAiExecutionService({ session, api: {} as ApiClient });
    await expect(service.connectDevice()).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: {
        code: 'agent.device-required',
        message: 'Local AI requires the macOS app.',
      },
    });
  });

  it('discovers each provider and publishes its offers to the connected device session', async () => {
    const offer = (
      adapterId: 'codex-cli' | 'claude-code-cli',
    ): AgentModelSummary => ({
      id: `device:${adapterId}:model`,
      executionLocation: 'device',
      availability: 'available',
      displayName: adapterId,
      deviceModel: {
        adapterId,
        runtimeModelId: 'model',
        capabilities: {
          streaming: true,
          tools: true,
          structuredOutput: false,
          vision: true,
        },
      },
    });
    const discover = vi.fn(
      async (_signal?: AbortSignal, provider?: 'codex' | 'claude') => ({
        models: [
          offer(provider === 'codex' ? 'codex-cli' : 'claude-code-cli'),
          {
            ...offer('codex-cli'),
            id: 'device:acp:gemini:model',
            deviceModel: {
              ...offer('codex-cli').deviceModel,
              adapterId: 'acp:gemini',
            },
          } as unknown as AgentModelSummary,
        ],
        diagnostics: [],
      }),
    );
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover,
      agentCatalog: async () => ({
        registry: 'current' as const,
        agents: [
          {
            id: 'acp:gemini',
            displayName: 'Gemini CLI',
            tier: 'popular' as const,
          },
        ],
      }),
      execute: async function* () {},
      acknowledge: async () => undefined,
      status: async () => null,
      dispose: async () => undefined,
    } as LocalAiHost;
    const connectedSession = {
      getSnapshot: () => ({
        status: 'authenticated',
        principal: { userId: 'user', sessionId: 'session' },
      }),
      requireRequestAuthorization: () => ({ credential: 'token' }),
      subscribe: () => () => undefined,
    } as unknown as BrowserAuthSession;
    const updateDiscovery = vi.fn(async (_input: unknown) => true);
    const api = {
      localAi: {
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
        updateDiscovery,
      },
    } as unknown as ApiClient;
    const service = createAiExecutionService({
      localHost: () => host,
      session: connectedSession,
      api,
    });
    try {
      expect(await service.discoverDeviceModels()).toEqual([]);
      expect(
        discover.mock.calls.map(([, provider]) => provider).sort(),
      ).toEqual(['claude', 'codex']);
      expect(updateDiscovery).toHaveBeenCalledTimes(2);
      expect(updateDiscovery.mock.calls.at(-1)?.[0]).toMatchObject({
        deviceId: 'device',
        connectionId: 'connection',
        discovery: { models: [offer('codex-cli'), offer('claude-code-cli')] },
      });
      for (const [input] of updateDiscovery.mock.calls)
        for (const model of (input as { discovery: AgentModelDiscovery })
          .discovery.models)
          expect(['codex-cli', 'claude-code-cli']).toContain(
            model.deviceModel?.adapterId,
          );
    } finally {
      await service.dispose();
    }
  });
});
