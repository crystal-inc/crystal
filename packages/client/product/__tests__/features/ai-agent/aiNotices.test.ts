import { ORPCError } from '@orpc/client';
import { describe, expect, it } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  agentFailureMessage,
  composerNotices,
  GENERIC_DELIVERY_FAILURE,
  GENERIC_TURN_FAILURE,
  localModelsNote,
} from '@/features/ai-agent/domain/aiNotices';

const crystal: AgentModelSummary = {
  id: 'crystal',
  displayName: 'Crystal',
  executionLocation: 'crystal',
  availability: 'available',
};

describe('agentFailureMessage', () => {
  it('maps transport codes, offline and known client signals to sentences', () => {
    expect(
      agentFailureMessage(
        new ORPCError('SERVICE_UNAVAILABLE', { status: 503 }),
      ),
    ).toBe('Serwer Crystal jest chwilowo niedostępny.');
    expect(agentFailureMessage(new TypeError('Failed to fetch'))).toMatch(
      /Brak połączenia/,
    );
    expect(agentFailureMessage(new Error('LOCAL_AI_DEVICE_REQUIRED'))).toBe(
      'Lokalne AI wymaga aplikacji Crystal na macOS.',
    );
  });

  it('never returns raw exception text', () => {
    const raw = new Error('ZodError: [{"path":["turn"]}]');
    expect(agentFailureMessage(raw)).toBe(GENERIC_TURN_FAILURE);
    expect(agentFailureMessage(raw, GENERIC_DELIVERY_FAILURE)).toBe(
      GENERIC_DELIVERY_FAILURE,
    );
    expect(agentFailureMessage('string throw')).toBe(GENERIC_TURN_FAILURE);
  });
});

describe('relevance', () => {
  it('keeps the device-required diagnostic out of the composer', () => {
    expect(
      composerNotices({
        catalog: {
          status: 'ready',
          models: [crystal],
          diagnostics: [
            { code: 'agent.device-required', message: 'Device required' },
          ],
        },
        selectedModel: { models: [crystal], id: 'crystal' },
      }),
    ).toEqual([]);
    expect(
      localModelsNote(
        [crystal],
        [{ code: 'agent.device-required', message: 'Device required' }],
      ),
    ).toBe('Dostępne w aplikacji Crystal na macOS.');
  });
});
