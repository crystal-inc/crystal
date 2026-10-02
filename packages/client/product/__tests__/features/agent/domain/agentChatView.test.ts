import type { AgentSessionEvent, AgentSessionEventPayload } from '@repo/api-contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import { EMPTY_AGENT_TIMELINE, foldAgentEvents } from '@/features/agent/domain/agentTimeline';

let seq = 0;
beforeEach(() => { seq = 0; });
const at = (payload: AgentSessionEventPayload, turnId = 't1', sessionPath: string[] = []): AgentSessionEvent => ({
  seq: ++seq, turnId, sessionPath, payload, createdAt: '2026-10-01T10:00:00.000Z',
});
const asset = `sha256:${'a'.repeat(64)}`;

describe('agent chat view', () => {
  it('groups spawned agents under their parent tool by task index with final scores', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'tool.started', step: 1, toolCallId: 'spawn', name: 'spawn_agents', subject: null, count: 2 }),
      at({ kind: 'agent.spawned', childSessionId: 'c2', childTurnId: 'ct2', toolCallId: 'spawn', index: 1, frameId: 'f2', name: 'Wariant B', brief: 'Zrób drugi wariant', modelId: 'crystal:test' }),
      at({ kind: 'agent.spawned', childSessionId: 'c1', childTurnId: 'ct1', toolCallId: 'spawn', index: 0, frameId: 'f1', name: null, brief: 'Zrób pierwszy wariant', modelId: 'crystal:test' }),
      at({ kind: 'message.completed', step: 1, text: 'Gotowe' }, 'ct1', ['c1']),
      at({ kind: 'agent.completed', childSessionId: 'c1', childTurnId: 'ct1', frameId: 'f1', status: 'completed', code: null, overall: 8.5 }),
      at({ kind: 'agent.completed', childSessionId: 'c2', childTurnId: 'ct2', frameId: 'f2', status: 'failed', code: 'step-limit', overall: null }),
    ]);
    const [tool] = buildAgentChatView({ timeline, pending: [] })[0]!.items;
    expect(tool).toMatchObject({ kind: 'tool', label: 'Agenci pomocniczy', subagents: [
      { childSessionId: 'c1', label: 'Agent pomocniczy 1', statusLabel: 'Gotowe', scoreLabel: 'Ocena projektu: 8,5/10', frameId: 'f1', brief: 'Zrób pierwszy wariant', items: [{ kind: 'text', text: 'Gotowe' }] },
      { childSessionId: 'c2', label: 'Wariant B', statusLabel: 'Nie powiodło się', scoreLabel: null, frameId: 'f2' },
    ] });
    expect(buildAgentChatView({ timeline, pending: [] })[0]!.items).toHaveLength(1);
  });
  it('carries photo credit and the image description to the tool card', () => {
    const photoAttribution = { credit: 'Photo by Ana Example on Pexels', pageUrl: 'https://www.pexels.com/photo/1/' };
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [at({ kind: 'tool.completed', toolCallId: 'p', name: 'place_image', subject: 'Sunlit studio', count: 1, changedIds: ['image-1'], lint: null, photoAttribution })]);
    expect(buildAgentChatView({ timeline, pending: [] })[0]?.items).toEqual([expect.objectContaining({ label: 'Zdjęcie: Sunlit studio', photoAttribution })]);
  });
  it('words every item of a finished turn', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.queued', ordinal: 1, text: 'Make a hero', attachmentIds: [] }),
      at({ kind: 'turn.started', ordinal: 1 }),
      at({ kind: 'tool.completed', toolCallId: 'r', name: 'read', subject: null, count: 0, changedIds: [], lint: null }),
      at({ kind: 'tool.completed', toolCallId: 'e', name: 'edit', subject: 'Hero', count: 2, changedIds: ['a', 'b'], lint: { errorCount: 0, warningCount: 1 } }),
      at({ kind: 'look.image', toolCallId: 'l', assetRef: asset }),
      at({ kind: 'message.completed', step: 3, text: 'Gotowe.' }),
      at({ kind: 'notice', code: 'critic-unavailable', severity: 'warning' }),
      at({ kind: 'agent.spawned', childSessionId: 'c1', childTurnId: 'ct1', toolCallId: 'spawn-1', index: 0, frameId: 'f1', name: null, brief: 'Build the card', modelId: 'crystal:test' }),
      at({ kind: 'review.lint', round: 1, errorCount: 0, warningCount: 1 }),
      at({ kind: 'review.critique', round: 1, overall: 7.5, scores: { spacing: 7, hierarchy: 8, unknown: 3 }, fixes: [{ target: 'Hero', fix: 'More air.' }] }),
      at({ kind: 'turn.completed' }),
    ]);
    const [turn] = buildAgentChatView({ timeline, pending: [] });
    expect(turn).toMatchObject({ turnId: 't1', userText: 'Make a hero', pending: false, phase: 'completed', outcome: null });
    expect(turn!.items).toEqual([
      { kind: 'tool', key: 'tool:r', name: 'read', photoAttribution: null, label: 'Czytanie strony', statusLabel: 'gotowe', status: 'completed', detail: null, changedIds: [], lookAssetRefs: [], subagents: [] },
      { kind: 'tool', key: 'tool:e', name: 'edit', photoAttribution: null, label: 'Edycja: Hero · 2 warstwy', statusLabel: 'gotowe', status: 'completed', detail: 'Sprawdzenie: 1 ostrzeżenie', changedIds: ['a', 'b'], lookAssetRefs: [], subagents: [] },
      { kind: 'tool', key: 'tool:l', name: 'look', photoAttribution: null, label: 'Podgląd', statusLabel: 'gotowe', status: 'completed', detail: null, changedIds: [], lookAssetRefs: [asset], subagents: [] },
      { kind: 'text', key: 'text:3', text: 'Gotowe.', streaming: false },
      { kind: 'notice', key: 'notice:7', notice: expect.objectContaining({ id: 'agent-notice:t1:7', severity: 'warning' }) },
      { kind: 'child', key: 'child:c1', label: 'Agent pomocniczy 1', statusLabel: 'Pracuje…', done: false, childSessionId: 'c1', frameId: 'f1', brief: 'Build the card', scoreLabel: null, items: [] },
    ]);
    expect(turn!.review).toEqual({
      lines: ['Lint: 1 ostrzeżenie', 'Ocena projektu: 7,5/10'],
      scores: [{ label: 'Hierarchia', score: 8 }, { label: 'Odstępy', score: 7 }],
      fixes: [{ target: 'Hero', fix: 'More air.' }],
    });
  });

  it('shows a failure or a stop as the turn outcome', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] }, 'a'),
      at({ kind: 'turn.failed', code: 'model-overloaded' }, 'a'),
      at({ kind: 'turn.queued', ordinal: 2, text: 'B', attachmentIds: [] }, 'b'),
      at({ kind: 'turn.cancelled' }, 'b'),
    ]);
    const [failed, cancelled] = buildAgentChatView({ timeline, pending: [] });
    expect(failed!.outcome).toMatchObject({ id: 'agent-turn:model-overloaded', severity: 'error', action: 'retry-turn' });
    expect(cancelled!.outcome).toMatchObject({ id: 'agent-turn:cancelled', severity: 'info' });
    expect(failed!.review).toBeNull();
  });

  it('shows a sent message before its turn reaches the log', () => {
    const view = buildAgentChatView({ timeline: EMPTY_AGENT_TIMELINE, pending: [{ turnId: 'p1', text: 'Darker' }] });
    expect(view).toEqual([{ turnId: 'p1', userText: 'Darker', pending: true, phase: 'queued', items: [], review: null, outcome: null }]);
  });
});
