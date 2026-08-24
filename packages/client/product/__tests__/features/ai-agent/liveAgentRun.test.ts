import type { AgentRunEvent } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createLiveAgentRun } from '@/features/ai-agent/liveAgentRun';

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function streamEvents(events: readonly AgentRunEvent[]) {
  return {
    async *[Symbol.asyncIterator]() {
      yield* events;
    },
  };
}

function node(
  id: string,
  parentId: string | null,
  status: 'pending' | 'running' | 'completed' | 'failed' = 'running',
): AgentRunEvent {
  return {
    kind: 'agent.discovered',
    runId: 'run-1',
    node: {
      id,
      parentId,
      label: id,
      status,
      capabilities: { directInput: false, targetedStop: false },
    },
  };
}

describe('createLiveAgentRun', () => {
  it('reconciles orphan activity into an arbitrarily deep tree and waits for every descendant', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      node('child', 'root'),
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'great-grandchild',
        turnId: 'turn-great-grandchild',
        phase: 'final',
        item: {
          kind: 'message',
          id: 'deep-output',
          role: 'assistant',
          content: 'Reached depth four',
        },
      },
      node('grandchild', 'child'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'child',
        status: 'completed',
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'grandchild',
        status: 'completed',
      },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-root',
        outcome: 'completed',
      },
      {
        kind: 'run.terminal',
        runId: 'run-1',
        outcome: 'completed',
      },
      node('great-grandchild', 'grandchild'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'great-grandchild',
        status: 'completed',
      },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    expect(run.start('Inspect recursively', 'claude-sonnet')).toBe(true);
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: {
        nodes: {
          root: { status: 'completed' },
          child: { parentId: 'root', status: 'completed' },
          grandchild: { parentId: 'child', status: 'completed' },
          'great-grandchild': {
            parentId: 'grandchild',
            status: 'completed',
            transcript: [{ id: 'deep-output', content: 'Reached depth four' }],
          },
        },
      },
    });
  });

  it('isolates a failed child and keeps a provider replacement as a separate sibling', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      node('failed-child', 'root'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'failed-child',
        status: 'failed',
      },
      node('replacement-child', 'root'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'replacement-child',
        status: 'completed',
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'completed',
      },
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Retry natively', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: {
        nodes: {
          root: { status: 'completed' },
          'failed-child': { status: 'failed' },
          'replacement-child': { status: 'completed' },
        },
      },
    });
  });

  it('accepts a final terminal event after the provider reopens the same turn', async () => {
    const terminal: AgentRunEvent = {
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId: 'turn-root',
      outcome: 'completed',
    };
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      terminal,
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      terminal,
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Continue the same turn', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: { nodes: { root: { status: 'completed' } } },
    });
  });

  it('waits for a delegated child that is discovered after run.terminal', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-root',
        phase: 'final',
        item: {
          kind: 'delegation',
          id: 'delegation-child',
          childNodeIds: ['child'],
          label: 'Inspect with child',
          status: 'in-progress',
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
      node('child', 'root'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'child',
        status: 'completed',
      },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Wait for delegated child', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: {
        nodes: {
          root: {
            status: 'completed',
            transcript: [{ id: 'delegation-child', status: 'completed' }],
          },
          child: { parentId: 'root', status: 'completed' },
        },
      },
    });
  });

  it('keeps the terminal state when a provider sends a later additive diagnostic', async () => {
    const openRun = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' };
        yield {
          kind: 'agent.discovered',
          runId: 'run-1',
          node: {
            id: 'root-1',
            parentId: null,
            label: 'Main agent',
            status: 'completed',
            capabilities: { directInput: true, targetedStop: false },
          },
        };
        yield { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' };
        yield {
          kind: 'diagnostic',
          runId: 'run-1',
          level: 'warning',
          code: 'LATE_EVENT',
          message: 'Late provider diagnostic',
        };
      },
    }));
    const run = createLiveAgentRun({ transport: { openRun } });

    expect(run.start('Inspect the toolbar', 'claude-sonnet')).toBe(true);
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: { runId: 'run-1' },
    });
    expect(openRun).toHaveBeenCalledWith(
      { model: 'claude-sonnet', prompt: 'Inspect the toolbar' },
      expect.any(AbortSignal),
    );
  });

  it('fails a stream that ends without run.terminal', async () => {
    const run = createLiveAgentRun({
      transport: {
        async openRun() {
          return {
            async *[Symbol.asyncIterator]() {
              yield { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' };
            },
          };
        },
      },
    });

    expect(run.start('Inspect the toolbar', 'claude-sonnet')).toBe(true);
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'failed',
      projection: { runId: 'run-1' },
    });
  });

  it('can reset a failed run before starting another attempt', async () => {
    const openRun = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' };
      },
    }));
    const run = createLiveAgentRun({ transport: { openRun } });

    expect(run.start('First attempt', 'claude-sonnet')).toBe(true);
    await settle();
    expect(run.getState().kind).toBe('failed');

    run.reset();

    expect(run.getState().kind).toBe('idle');
    expect(run.start('Second attempt', 'claude-sonnet')).toBe(true);
    expect(openRun).toHaveBeenCalledTimes(2);
  });
});
