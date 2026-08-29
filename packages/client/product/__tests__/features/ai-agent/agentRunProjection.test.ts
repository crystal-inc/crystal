import { expect, it } from 'vitest';
import type { AgentRunEvent } from '@repo/api-contracts';
import { createAgentRunProjector } from '@/features/ai-agent/agentRunProjection';

it('keeps a root nonterminal until every nested descendant is authoritative terminal', () => {
  const projector = createAgentRunProjector();
  const events: AgentRunEvent[] = [
    { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
    {
      kind: 'agent.discovered',
      runId: 'run-1',
      node: {
        id: 'root',
        parentId: null,
        label: 'Root',
        status: 'running',
        capabilities: { directInput: false, targetedStop: false },
      },
    },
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

it('retains the owning turn identity for projected transcript items', () => {
  const projector = createAgentRunProjector();
  projector.apply({ kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' });
  projector.apply({
    kind: 'agent.discovered',
    runId: 'run-1',
    node: {
      id: 'root',
      parentId: null,
      label: 'Root',
      status: 'running',
      capabilities: { directInput: false, targetedStop: false },
    },
  });
  projector.apply({
    kind: 'transcript.upserted',
    runId: 'run-1',
    nodeId: 'root',
    turnId: 'turn-2',
    phase: 'final',
    item: {
      kind: 'message',
      id: 'assistant-message',
      role: 'assistant',
      content: 'Done',
    },
  });

  expect(
    projector.getProjection()?.nodes.root?.transcriptTurnIdByItemId,
  ).toEqual({ 'assistant-message': 'turn-2' });
});
