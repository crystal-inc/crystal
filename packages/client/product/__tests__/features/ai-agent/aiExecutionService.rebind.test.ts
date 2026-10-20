import { ORPCError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';
import type {
  AgentModelSummary,
  AgentSessionSummary,
} from '@repo/api-contracts';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import type { LocalAiHost } from '@/platform';
import type { ApiClient } from '@/shared/api/client';

const offer: AgentModelSummary = {
  id: 'device:codex-cli:model',
  displayName: 'Codex',
  executionLocation: 'device',
  availability: 'available',
  deviceModel: {
    adapterId: 'codex-cli',
    runtimeModelId: 'model',
    capabilities: {
      streaming: true,
      tools: true,
      structuredOutput: false,
      vision: true,
    },
  },
};
const running: AgentSessionSummary = {
  sessionId: 'agent-session',
  documentId: 'document',
  model: { id: offer.id, executionLocation: 'device' },
  title: null,
  lastTurn: { turnId: 'turn', status: 'running' },
  createdAt: '2026-10-09T08:27:00.000Z',
};

describe('device catalogue and running-session recovery', () => {
  it.each(['catalogue-refresh', 'automatic-reconnect'] as const)(
    'rebinds the running session after the device connection drops, through %s',
    async (mode) => {
      const credential = 'first';
      const dropConnection = new Map<number, () => void>();
      let connectionNumber = 0;
      let modelConnection: string | null = null;
      let boundConnection: string | null = null;
      let refused = 0;
      let discoveryDelayed = false;
      let publishModel!: () => void;
      const modelReady = new Promise<void>((resolve) => {
        publishModel = resolve;
      });
      const auth = {
        getSnapshot: () => ({
          status: 'authenticated',
          principal: { userId: 'user', sessionId: 'login' },
        }),
        requireRequestAuthorization: () => ({
          credential,
          credentials: 'omit',
          headers: {},
        }),
        subscribe: () => () => {},
      } as unknown as BrowserAuthSession;
      const host = {
        bindPrincipal: async () => {},
        deviceId: async () => 'device',
        publicKey: async () => 'key',
        signDeviceChallenge: async () => 'signature',
        discover: async (
          _signal?: AbortSignal,
          provider?: 'codex' | 'claude',
        ) => {
          if (discoveryDelayed && provider === 'codex') await modelReady;
          return {
            models: provider === 'codex' ? [offer] : [],
            diagnostics: [],
          };
        },
      } as unknown as LocalAiHost;
      const api = {
        localAi: {
          deviceChallenge: async () => ({
            challengeId: 'challenge',
            bytes: 'bytes',
            expiresAtMs: 1,
          }),
          connect: async (
            _input: unknown,
            options?: { signal?: AbortSignal },
          ) => {
            const number = ++connectionNumber;
            modelConnection = null;
            return (async function* () {
              yield {
                kind: 'connected',
                connectionId: `connection-${number}`,
                generation: number,
              };
              await new Promise<void>((resolve) => {
                dropConnection.set(number, resolve);
                options?.signal?.addEventListener('abort', () => resolve(), {
                  once: true,
                });
              });
            })();
          },
          updateDiscovery: async (input: {
            discovery: { models: readonly AgentModelSummary[] };
            connectionId: string;
          }) => {
            if (input.discovery.models.some((model) => model.id === offer.id))
              modelConnection = input.connectionId;
            return true;
          },
        },
        agent: {
          listSessions: async () => ({ sessions: [running] }),
          rebindSession: async ({
            device,
          }: {
            device: { connectionId: string };
          }) => {
            if (modelConnection !== device.connectionId) {
              refused += 1;
              throw new ORPCError('AGENT_MODEL_UNAVAILABLE', { status: 409 });
            }
            boundConnection = device.connectionId;
            return { connected: true };
          },
        },
      } as unknown as ApiClient;
      const execution = createAiExecutionService({
        localHost: () => host,
        session: auth,
        api,
        reconnectDelaysMs: [0],
      });
      const sessions = createAgentSessionService({
        api,
        connectDevice: () => execution.connectDevice(),
        discoverDeviceModels: () => execution.discoverDeviceModels(),
        subscribeDeviceConnected: (listener) =>
          execution.subscribeConnected(listener),
        uploadBaseUrl: 'https://api.crystal.design',
        getAuthorization: async () => ({
          credential,
          credentials: 'omit',
          headers: {},
        }),
      });
      try {
        await execution.discoverDeviceModels();
        await sessions.listSessions('document');
        await vi.waitFor(() => expect(boundConnection).toBe('connection-1'));
        discoveryDelayed = true;
        // The server ends the device stream; the service reconnects on its own.
        dropConnection.get(1)?.();
        await vi.waitFor(() => expect(connectionNumber).toBe(2));
        await vi.waitFor(() => expect(refused).toBeGreaterThan(0));
        expect(boundConnection).toBe('connection-1');
        // Discovery may finish well after connect. No new chat message or session-list poll occurs.
        const refreshed =
          mode === 'catalogue-refresh'
            ? execution.discoverDeviceModels()
            : undefined;
        publishModel();
        await refreshed;
        await vi.waitFor(() => expect(boundConnection).toBe('connection-2'));
      } finally {
        sessions.dispose();
        await execution.dispose();
      }
    },
  );
});
