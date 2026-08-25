import type { AgentRunEvent } from '@repo/api-contracts';
import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createLiveAgentRun } from '@/features/ai-agent/liveAgentRun';

async function settle(run: ReturnType<typeof createLiveAgentRun>): Promise<void> {
  if (run.getState().kind === 'terminal' || run.getState().kind === 'failed') return;
  await new Promise<void>((resolve) => {
    const unsubscribe = run.subscribe(() => {
      const kind = run.getState().kind;
      if (kind !== 'terminal' && kind !== 'failed') return;
      unsubscribe();
      resolve();
    });
  });
}

it.prop([
  fc.array(fc.constantFrom<'optimistic' | 'terminal'>('optimistic', 'terminal'), {
    maxLength: 20,
  }),
], { numRuns: 40 })(
  'duplicate optimistic and terminal delivery is idempotent and final transcript wins',
  async (duplicates) => {
    const optimisticItem = {
      kind: 'message',
      id: 'answer',
      role: 'assistant',
      content: 'Working',
    } as const;
    const optimistic: AgentRunEvent = {
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-root',
      phase: 'optimistic',
      item: optimisticItem,
    };
    const terminal: AgentRunEvent = {
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-root',
      outcome: 'completed',
    };
    const events: AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      {
        kind: 'agent.discovered',
        runId: 'run-1',
        node: {
          id: 'root',
          parentId: null,
          label: 'root',
          status: 'running',
          capabilities: { directInput: false, targetedStop: false },
        },
      },
      optimistic,
      {
        ...optimistic,
        phase: 'final',
        item: { ...optimisticItem, content: 'Final answer' },
      },
      ...duplicates.map((kind) =>
        kind === 'optimistic' ? optimistic : terminal,
      ),
      terminal,
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
    ];
    const run = createLiveAgentRun({
      transport: {
        openRun: async () => ({
          async *[Symbol.asyncIterator]() {
            yield* events;
          },
        }),
      },
    });

    run.start('Finish once', 'claude-sonnet');
    await settle(run);

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: {
        nodes: {
          root: {
            status: 'completed',
            transcript: [{ id: 'answer', content: 'Final answer' }],
          },
        },
      },
    });
  },
);

it.prop([
  fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'),
  fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'),
  fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'),
], { numRuns: 32 })(
  'a status-terminal prior turn cannot reclaim a genuine current turn through delayed delivery',
  async (olderPhase, currentPhase, repeatedOlderPhase) => {
    const transcript = (
      turnId: 'turn-a' | 'turn-b',
      phase: 'optimistic' | 'final',
    ): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase,
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      {
        kind: 'agent.discovered',
        runId: 'run-1',
        node: {
          id: 'root',
          parentId: null,
          label: 'root',
          status: 'running',
          capabilities: { directInput: false, targetedStop: false },
        },
      },
      transcript('turn-a', olderPhase),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'completed',
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      transcript('turn-b', currentPhase),
      transcript('turn-a', repeatedOlderPhase),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-a',
        outcome: 'failed',
      },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-b',
        outcome: 'interrupted',
      },
    ];
    const run = createLiveAgentRun({
      transport: {
        openRun: async () => ({
          async *[Symbol.asyncIterator]() {
            yield* events;
          },
        }),
      },
    });

    run.start('Keep turn B', 'claude-sonnet');
    await settle(run);

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'interrupted' } } },
    });
  },
);

it.prop([
  fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'),
  fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'),
  fc.constantFrom<'turn-a' | 'turn-b'>('turn-a', 'turn-b'),
], { numRuns: 24 })(
  'a reopened node accepts its authoritative terminal despite stale prior-turn delivery',
  async (initialPhase, repeatedPhase, terminalTurnId) => {
    const transcript = (phase: 'optimistic' | 'final'): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-a',
      phase,
      item: { kind: 'message', id: 'turn-a', role: 'assistant', content: 'A' },
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      {
        kind: 'agent.discovered',
        runId: 'run-1',
        node: {
          id: 'root',
          parentId: null,
          label: 'root',
          status: 'running',
          capabilities: { directInput: false, targetedStop: false },
        },
      },
      transcript(initialPhase),
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-a',
        outcome: 'completed',
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      transcript(repeatedPhase),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: terminalTurnId,
        outcome: 'completed',
      },
    ];
    const run = createLiveAgentRun({
      transport: {
        openRun: async () => ({
          async *[Symbol.asyncIterator]() {
            yield* events;
          },
        }),
      },
    });

    run.start('Reopen safely', 'claude-sonnet');
    await settle(run);

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'completed' } } },
    });
  },
);
