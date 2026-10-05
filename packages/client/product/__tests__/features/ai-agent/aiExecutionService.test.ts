import { describe, expect, it } from 'vitest';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';

const session = {
  getSnapshot: () => ({ status: 'authenticated', principal: { userId: 'u1', sessionId: 's1' } }),
  subscribe: () => () => undefined,
} as unknown as BrowserAuthSession;

describe('AiExecutionService (agent era)', () => {
  it('offers the device connection and disposal only', () => {
    const service = createAiExecutionService({ session, api: {} as ApiClient });
    expect(Object.keys(service).sort()).toEqual(['connectDevice', 'dispose', 'subscribeConnected']);
  });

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
});
