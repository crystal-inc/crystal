import { ORPCError } from '@orpc/client';
import { describe, expect, it } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  agentFailureMessage,
  composerNotices,
  conversationTurnMessage,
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
    expect(agentFailureMessage(new Error('Conversation not found: c-1'))).toBe(
      'Ta rozmowa już nie istnieje.',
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

  it('reports one notice per sentence', () => {
    const notices = composerNotices({
      runFailure: { message: 'Same', retryable: true },
      recoverySaveFailure: 'Same',
    });
    expect(notices.map((notice) => notice.id)).toEqual(['run:failed']);
  });
});

describe('conversationTurnMessage', () => {
  it('translates the client’s own sentences and keeps a specific stored cause', () => {
    expect(
      conversationTurnMessage(
        'failed',
        'The agent could not complete this turn',
      ),
    ).toBe('Agent nie ukończył tej odpowiedzi.');
    expect(
      conversationTurnMessage('interrupted', 'The provider connection closed'),
    ).toBe('The provider connection closed');
    expect(conversationTurnMessage('failed', undefined)).toBe(
      'Agent nie ukończył tej odpowiedzi.',
    );
  });
});
