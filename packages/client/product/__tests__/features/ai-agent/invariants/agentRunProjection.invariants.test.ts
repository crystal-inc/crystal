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

it.prop([
  fc.array(fc.constantFrom<'optimistic' | 'final'>('optimistic', 'final'), {
    maxLength: 30,
  }),
])('repeated transcript delivery is idempotent and final content wins', (phases) => {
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

  expect(projection?.nodes.root?.transcript).toEqual([{
    kind: 'message',
    id: 'answer',
    role: 'assistant',
    content: 'Final',
  }]);
});
it('keeps a root nonterminal until every nested descendant is authoritative terminal', () => {
  const projector = createAgentRunProjector();
  const events: AgentRunEvent[] = [
    opened,
    root,
    {
      kind: 'agent.discovered',
      runId: 'run-1',
      node: {
        id: 'child',
        parentId: 'root',
        label: 'Child',
        status: 'completed',
        capabilities: { directInput: false, targetedStop: false },
      },
    },
    {
      kind: 'agent.discovered',
      runId: 'run-1',
      node: {
        id: 'grandchild',
        parentId: 'child',
        label: 'Grandchild',
        status: 'running',
        capabilities: { directInput: false, targetedStop: true },
      },
    },
    {
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-root',
      outcome: 'completed',
    },
    { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
  ];
  for (const event of events) projector.apply(event);
  expect(projector.isRecursivelyTerminal()).toBe(false);

  projector.apply({
    kind: 'node.status.changed',
    runId: 'run-1',
    nodeId: 'grandchild',
    status: 'completed',
  });
  projector.apply({
    kind: 'turn.terminal',
    runId: 'run-1',
    nodeId: 'grandchild',
    turnId: 'turn-grandchild',
    outcome: 'completed',
  });
  expect(projector.isRecursivelyTerminal()).toBe(true);
});
