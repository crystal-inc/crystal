import type { AgentRunEvent } from '@repo/api-contracts';
import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createLiveAgentRun } from '@/features/ai-agent/liveAgentRun';

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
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
    await settle();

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
