import { describe, expect, it, vi } from 'vitest';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import type { BrowserAuthSession } from '@/features/auth/authSession';

const crystal = {
  models: [{ id: 'crystal:google-vertex:gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', executionLocation: 'crystal' as const, availability: 'available' as const }],
  diagnostics: [],
};
const session = {
  getSnapshot: () => ({ status: 'authenticated', principal: { userId: 'u1', sessionId: 's1' } }),
  subscribe: () => () => undefined,
} as unknown as BrowserAuthSession;

describe('AiExecutionService (agent era)', () => {
  it('offers the device connection, discovery and disposal only', () => {
    const service = createAiExecutionService({ session, api: {} as ApiClient });
    expect(Object.keys(service).sort()).toEqual(['connectDevice', 'discover', 'dispose']);
  });

  it('reports the device as required where the host has no local AI', async () => {
    const listModels = vi.fn(async () => crystal);
    const api = { agent: { listModels }, ai: { listModels } } as unknown as ApiClient;
    const service = createAiExecutionService({ session, api });
    const discovery = await service.discover();
    expect(discovery.models.map((model) => model.id)).toEqual(['crystal:google-vertex:gemini-2.5-pro']);
    expect(discovery.diagnostics.map((diagnostic) => diagnostic.code)).toContain('agent.device-required');
  });
});
