import type { AgentRunEvent } from '@repo/api-contracts';
import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createAgentRunProjector } from '@/features/ai-agent/agentRunProjection';

const opened: AgentRunEvent = {
  kind: 'run.opened',
  runId: 'run-1',
  rootNodeId: 'root',
};
const root: AgentRunEvent = {
  kind: 'agent.discovered',
  runId: 'run-1',
  node: {
    id: 'root',
    parentId: null,
    label: 'Root',
    status: 'running',
    capabilities: { directInput: false, targetedStop: false },
  },
};

const terminalOutcome = fc.constantFrom<'completed' | 'failed' | 'interrupted'>(
  'completed',
  'failed',
  'interrupted',
);

function statusForTerminalOutcome(
  outcome: 'completed' | 'failed' | 'interrupted',
) {
  return outcome;
}

it.prop([
  fc.array(fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'), {
    maxLength: 30,
  }),
])(
  'repeated transcript delivery is idempotent and final content wins',
  (phases) => {
    const projector = createAgentRunProjector();
    projector.apply(opened);
    projector.apply(root);
    for (const phase of phases) {
      projector.apply({
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-root',
        phase,
        item: {
          kind: 'message',
          id: 'answer',
          role: 'assistant',
          content: phase === 'final' ? 'Final' : 'Working',
        },
      });
    }
    const projection = projector.apply({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-root',
      phase: 'final',
      item: {
        kind: 'message',
        id: 'answer',
        role: 'assistant',
        content: 'Final',
      },
    });

    expect(projection?.nodes.root?.transcript).toEqual([
      {
        kind: 'message',
        id: 'answer',
        role: 'assistant',
        content: 'Final',
      },
    ]);
  },
);

it.prop([
  terminalOutcome,
  fc.array(terminalOutcome, { maxLength: 20 }),
  terminalOutcome,
  fc.array(terminalOutcome, { maxLength: 20 }),
])(
  'the first terminal owns each turn and stale replay cannot close its replacement',
  (firstOutcome, duplicateOldOutcomes, replacementOutcome, staleOutcomes) => {
    const projector = createAgentRunProjector();
    projector.apply(opened);
    projector.apply(root);

    projector.apply({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-old',
      outcome: firstOutcome,
    });
    for (const outcome of duplicateOldOutcomes) {
      projector.apply({
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-old',
        outcome,
      });
    }
    expect(projector.getProjection()?.nodes.root?.status).toBe(
      statusForTerminalOutcome(firstOutcome),
    );

    projector.apply({
      kind: 'node.status.changed',
      runId: 'run-1',
      nodeId: 'root',
      status: 'running',
    });
    projector.apply({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-replacement',
      phase: 'optimistic',
      item: {
        kind: 'message',
        id: 'replacement-progress',
        role: 'assistant',
        content: 'Working',
      },
    });
    for (const outcome of staleOutcomes) {
      projector.apply({
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-old',
        outcome,
      });
    }
    expect(projector.getProjection()?.nodes.root?.status).toBe('running');

    projector.apply({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-replacement',
      outcome: replacementOutcome,
    });
    for (const outcome of staleOutcomes) {
      projector.apply({
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-old',
        outcome,
      });
    }
    expect(projector.getProjection()?.nodes.root?.status).toBe(
      statusForTerminalOutcome(replacementOutcome),
    );

    const reordered = createAgentRunProjector();
    reordered.apply(opened);
    reordered.apply(root);
    reordered.apply({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-old',
      phase: 'optimistic',
      item: {
        kind: 'message',
        id: 'old-progress',
        role: 'assistant',
        content: 'Old work',
      },
    });
    reordered.apply({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-replacement',
      phase: 'optimistic',
      item: {
        kind: 'message',
        id: 'replacement-progress',
        role: 'assistant',
        content: 'Replacement work',
      },
    });
    reordered.apply({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-replacement',
      outcome: replacementOutcome,
    });
    reordered.apply({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-old',
      outcome: firstOutcome,
    });
    expect(reordered.getProjection()?.nodes.root?.status).toBe(
      statusForTerminalOutcome(replacementOutcome),
    );
  },
);
