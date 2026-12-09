import { describe, expect, it } from 'vitest';
import type {
  AgentSessionModelOption,
  AgentSessionSummary,
} from '@repo/api-contracts';
import {
  behaviorRewriteMessage,
  chooseBehaviorRewriteModel,
} from '@/features/editor/core/operations/behavior/rewriteBehaviorEntry';

const model = (
  id: string,
  availability: AgentSessionModelOption['availability'] = 'available',
) =>
  ({
    id,
    displayName: id,
    executionLocation: 'crystal',
    availability,
    vision: false,
  }) as AgentSessionModelOption;
const session = (modelId: string) =>
  ({
    sessionId: 's',
    documentId: 'd',
    model: { id: modelId, executionLocation: 'crystal' },
    title: null,
    lastTurn: null,
    createdAt: '',
  }) as AgentSessionSummary;

describe('behavior rewrite', () => {
  it('names the node and entry and carries the description as quoted data', () => {
    const text = behaviorRewriteMessage({
      nodeId: 'n1',
      entryId: 'e1',
      description: 'Say "hi"\nthen go',
    });
    expect(text).toContain('node "n1"');
    expect(text).toContain('Entry id: "e1"');
    expect(text).toContain('Keep this id and its enabled flag unchanged');
    expect(text).toContain(JSON.stringify('Say "hi"\nthen go'));
    expect(text).toMatch(/code .*params and title/);
  });

  it('runs on the last-used model while available, else the first available', async () => {
    const models = [model('a'), model('b'), model('gone', 'unavailable')];
    const service = (sessions: AgentSessionSummary[]) => ({
      listModels: async () => ({ models, diagnostics: [] }),
      listSessions: async () => sessions,
    });
    expect(
      (await chooseBehaviorRewriteModel(service([session('b')]), 'd'))?.id,
    ).toBe('b');
    expect(
      (await chooseBehaviorRewriteModel(service([session('gone')]), 'd'))?.id,
    ).toBe('a');
    expect((await chooseBehaviorRewriteModel(service([]), 'd'))?.id).toBe('a');
  });

  it('uses the latest approved model for new tasks when the last-used release is excluded', async () => {
    const older = 'device:claude-code-cli:claude-fable-5-1';
    const latest = 'device:claude-code-cli:claude-fable-5-2';
    const models = [
      model('device:claude-code-cli:claude-haiku-5-5'),
      model(older),
      model(latest),
    ];
    const service = {
      listModels: async () => ({ models, diagnostics: [] }),
      listSessions: async () => [session(older)],
    };

    expect((await chooseBehaviorRewriteModel(service, 'd'))?.id).toBe(latest);
  });
});
