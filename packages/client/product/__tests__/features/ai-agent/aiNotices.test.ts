import { ORPCError } from '@orpc/client';
import { describe, expect, it } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  agentFailureMessage,
  composerNotices,
  modelCatalogNotice,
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
  it.each(['__proto__'])(
    'uses English fallback for unknown exception %s',
    (message) => {
      expect(agentFailureMessage(new Error(message))).toBe(
        GENERIC_TURN_FAILURE,
      );
      expect(agentFailureMessage(new ORPCError(message))).toBe(
        GENERIC_TURN_FAILURE,
      );
    },
  );
  it('maps transport codes, offline and known client signals to sentences', () => {
    expect(
      agentFailureMessage(
        new ORPCError('SERVICE_UNAVAILABLE', { status: 503 }),
      ),
    ).toBe('The Crystal server is temporarily unavailable.');
    expect(agentFailureMessage(new TypeError('Failed to fetch'))).toMatch(
      /Cannot connect/,
    );
    expect(agentFailureMessage(new Error('LOCAL_AI_DEVICE_REQUIRED'))).toBe(
      'Local AI requires the Crystal macOS app.',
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
  it('reports an empty picker while allowing a conversation to keep its pinned model', () => {
    const luna: AgentModelSummary = {
      id: 'device:codex-cli:gpt-6-luna',
      displayName: 'GPT-6 Luna',
      executionLocation: 'device',
      availability: 'available',
    };
    const catalog = {
      status: 'ready' as const,
      models: [luna],
      diagnostics: [],
    };
    expect(composerNotices({ catalog })).toEqual([
      expect.objectContaining({ id: 'catalog:empty' }),
    ]);
    expect(
      composerNotices({
        catalog,
        selectedModel: { models: [luna], id: luna.id },
      }),
    ).toEqual([]);
  });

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
    ).toBe('Available in the Crystal macOS app.');
  });
});

describe('model catalog', () => {
  const missing = (
    id: string,
    reason: AgentModelSummary['unavailableReason'],
  ): AgentModelSummary => ({
    id,
    displayName: id,
    executionLocation: 'device',
    availability: 'unavailable',
    unavailableReason: reason,
  });

  it('has no notice when no device CLI is installed or signed in yet (the picker carries it)', () => {
    expect(
      modelCatalogNotice({
        status: 'ready',
        models: [
          missing('device:codex', 'agent.executable-missing'),
          missing('device:claude', 'agent.provider-not-authenticated'),
        ],
        diagnostics: [
          {
            code: 'agent.executable-missing',
            message: 'Codex is not installed',
          },
        ],
      }),
    ).toBeNull();
  });

  it('leaves an unavailable selected model to the picker, not the composer', () => {
    const signedOut = missing(
      'device:claude-code-cli:claude-opus-5',
      'agent.provider-not-authenticated',
    );
    expect(
      composerNotices({
        selectedModel: { models: [signedOut], id: signedOut.id },
      }),
    ).toEqual([]);
    expect(
      composerNotices({ selectedModel: { models: [], id: 'gone' } }),
    ).toEqual([]);
  });

  it('still warns when something is actually wrong', () => {
    expect(
      modelCatalogNotice({
        status: 'ready',
        models: [
          missing('device:codex', 'agent.executable-missing'),
          missing('device:claude', 'agent.process-startup-failed'),
        ],
        diagnostics: [],
      }),
    ).toEqual(
      expect.objectContaining({ id: 'catalog:empty', severity: 'warning' }),
    );
    expect(
      modelCatalogNotice({ status: 'error', models: [], diagnostics: [] }),
    ).toEqual(
      expect.objectContaining({ id: 'catalog:error', action: 'reload-models' }),
    );
  });
});
