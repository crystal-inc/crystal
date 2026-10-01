import { describe, expect, it } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';

const session = {
  getSnapshot: () => ({
    status: 'authenticated',
    principal: { userId: 'user', sessionId: 'session' },
  }),
  requireRequestAuthorization: () => ({ credential: 'token' }),
  subscribe: () => () => undefined,
} as unknown as BrowserAuthSession;

describe('connectDevice', () => {
  it('reports device-required without a local host', async () => {
    const service = createAiExecutionService({ session, api: {} as ApiClient });
    await expect(service.connectDevice()).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: {
        code: 'agent.device-required',
        message: 'Local AI requires the macOS app.',
      },
    });
    await service.dispose();
  });

  it('reports device-disconnected when the connection cannot start', async () => {
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => {
        throw new Error('helper down');
      },
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      onCanvasRequest: () => () => undefined,
    } as unknown as LocalAiHost;
    const service = createAiExecutionService({
      localHost: () => host,
      session,
      api: {} as ApiClient,
    });
    await expect(service.connectDevice()).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: {
        code: 'agent.device-disconnected',
        message: 'Local AI is unavailable on this device.',
      },
    });
    await service.dispose();
  });
});
