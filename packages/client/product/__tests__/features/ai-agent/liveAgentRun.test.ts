import type { AgentRunEvent } from '@repo/api-contracts';
import { ORPCError } from '@orpc/client';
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

  it('ignores a delayed terminal from a superseded turn after the node reopens', async () => {
    const turnTerminal = (
      turnId: string,
      outcome: 'completed' | 'interrupted',
    ): AgentRunEvent => ({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      outcome,
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-a',
        phase: 'final',
        item: { kind: 'message', id: 'turn-a', role: 'assistant', content: 'A' },
      },
      turnTerminal('turn-a', 'completed'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-b',
        phase: 'final',
        item: { kind: 'message', id: 'turn-b', role: 'assistant', content: 'B' },
      },
      turnTerminal('turn-a', 'completed'),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      turnTerminal('turn-b', 'interrupted'),
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Continue in a new turn', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      projection: { nodes: { root: { status: 'interrupted' } } },
    });
  });

  it('does not let a suppressed optimistic duplicate reclaim the current turn', async () => {
    const answer = (turnId: string, phase: 'optimistic' | 'final'): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase,
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const terminal = (turnId: string): AgentRunEvent => ({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      outcome: 'completed',
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      answer('turn-a', 'final'),
      terminal('turn-a'),
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      answer('turn-b', 'final'),
      answer('turn-a', 'final'),
      answer('turn-a', 'optimistic'),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      terminal('turn-b'),
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Keep turn B current', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'completed' } } },
    });
  });

  it('does not let an optimistic repeat from an interrupted turn reclaim a newer turn', async () => {
    const answer = (turnId: string): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase: 'optimistic',
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      answer('turn-a'),
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-a',
        outcome: 'interrupted',
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'root',
        status: 'running',
      },
      answer('turn-b'),
      answer('turn-a'),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-b',
        outcome: 'completed',
      },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Keep the newer turn current', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'completed' } } },
    });
  });

  it('accepts the first terminal of a new turn after stale reopen activity', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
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
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-a',
        phase: 'optimistic',
        item: { kind: 'message', id: 'stale-a', role: 'assistant', content: 'A' },
      },
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-b',
        outcome: 'interrupted',
      },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Accept terminal B', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'interrupted' } } },
    });
  });

  it('rejects a delayed first terminal when a genuine newer turn is current', async () => {
    const transcript = (turnId: string): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase: 'optimistic',
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      transcript('turn-a'),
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
      transcript('turn-b'),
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
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Keep genuine turn B', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'interrupted' } } },
    });
  });

  it('allows a known turn to reopen after stale activity from another terminal turn', async () => {
    const transcript = (turnId: string): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase: 'optimistic',
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const terminal = (
      turnId: string,
      outcome: 'completed' | 'interrupted' = 'completed',
    ): AgentRunEvent => ({
      kind: 'turn.terminal',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      outcome,
    });
    const running: AgentRunEvent = {
      kind: 'node.status.changed',
      runId: 'run-1',
      nodeId: 'root',
      status: 'running',
    };
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      transcript('turn-a'),
      terminal('turn-a'),
      running,
      transcript('turn-b'),
      terminal('turn-b'),
      running,
      transcript('turn-a'),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      terminal('turn-b', 'interrupted'),
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Reopen known turn B', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'interrupted' } } },
    });
  });

  it('keeps a turn terminal when its terminality arrived through a status event', async () => {
    const transcript = (turnId: string): AgentRunEvent => ({
      kind: 'transcript.upserted',
      runId: 'run-1',
      nodeId: 'root',
      turnId,
      phase: 'optimistic',
      item: { kind: 'message', id: turnId, role: 'assistant', content: turnId },
    });
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      transcript('turn-a'),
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
      transcript('turn-b'),
      transcript('turn-a'),
      {
        kind: 'run.terminal',
        runId: 'run-1',
        outcome: 'completed',
      },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-b',
        outcome: 'completed',
      },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Status terminal turn', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: { nodes: { root: { status: 'completed' } } },
    });
  });

  it('preserves the projection when run.opened is delivered repeatedly', async () => {
    const opened: AgentRunEvent = {
      kind: 'run.opened',
      runId: 'run-1',
      rootNodeId: 'root',
    };
    const events: readonly AgentRunEvent[] = [
      opened,
      node('root', null),
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-root',
        phase: 'final',
        item: { kind: 'message', id: 'answer', role: 'assistant', content: 'Kept' },
      },
      opened,
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'root',
        turnId: 'turn-root',
        outcome: 'completed',
      },
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Keep the projection', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: {
        nodes: { root: { transcript: [{ id: 'answer', content: 'Kept' }] } },
      },
    });
  });

  it('fails visibly when a second run.opened contradicts the active run', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null),
      { kind: 'run.opened', runId: 'run-2', rootNodeId: 'other-root' },
      {
        kind: 'agent.discovered',
        runId: 'run-2',
        node: {
          id: 'other-root',
          parentId: null,
          label: 'Other root',
          status: 'completed',
          capabilities: { directInput: false, targetedStop: false },
        },
      },
      { kind: 'run.terminal', runId: 'run-2', outcome: 'completed' },
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Reject the conflicting run', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'failed',
      projection: { runId: 'run-1', rootNodeId: 'root' },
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

  it('waits for a missing ancestor of an already discovered descendant', async () => {
    const events: readonly AgentRunEvent[] = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' },
      node('root', null, 'completed'),
      node('grandchild', 'child', 'completed'),
      { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' },
      node('child', 'root', 'completed'),
    ];
    const run = createLiveAgentRun({
      transport: { openRun: async () => streamEvents(events) },
    });

    run.start('Reconcile the missing parent', 'claude-sonnet');
    await settle();

    expect(run.getState()).toMatchObject({
      kind: 'terminal',
      projection: {
        nodes: {
          root: { parentId: null, status: 'completed' },
          child: { parentId: 'root', status: 'completed' },
          grandchild: { parentId: 'child', status: 'completed' },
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

  it('sends a provider-neutral Stop command only for a safe running node', async () => {
    let finishRun!: () => void;
    const runMayFinish = new Promise<void>((resolve) => {
      finishRun = resolve;
    });
    const stopNode = vi.fn(async () => true);
    const run = createLiveAgentRun({
      transport: {
        stopNode,
        async openRun() {
          return {
            async *[Symbol.asyncIterator]() {
              yield { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root' };
              yield node('root', null);
              yield {
                kind: 'agent.discovered',
                runId: 'run-1',
                node: {
                  id: 'child',
                  parentId: 'root',
                  label: 'Child',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
                },
              };
              await runMayFinish;
              yield {
                kind: 'node.status.changed',
                runId: 'run-1',
                nodeId: 'child',
                status: 'completed',
              };
              yield {
                kind: 'node.status.changed',
                runId: 'run-1',
                nodeId: 'root',
                status: 'completed',
              };
              yield { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' };
            },
          };
        },
      },
    });

    run.start('Stop only the child', 'claude-sonnet');
    await settle();

    await expect(run.stop('root')).resolves.toBe(false);
    await expect(run.stop('child')).resolves.toBe(true);
    expect(stopNode).toHaveBeenCalledExactlyOnceWith({
      runId: 'run-1',
      nodeId: 'child',
    });

    finishRun();
    await settle();
    await expect(run.stop('child')).resolves.toBe(false);
    expect(stopNode).toHaveBeenCalledOnce();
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

  it('maps a provider startup code to fixed install guidance without exposing raw details', async () => {
    const run = createLiveAgentRun({
      transport: {
        async openRun() {
          throw new ORPCError('AGENT_EXECUTABLE_MISSING', {
            message: 'raw stdout token=provider-secret',
          });
        },
      },
    });

    expect(run.start('Inspect the toolbar', 'claude-sonnet')).toBe(true);
    await settle();

    expect(run.getState()).toEqual({
      kind: 'failed',
      projection: null,
      message: 'Install the selected provider CLI, then retry.',
    });
    expect(JSON.stringify(run.getState())).not.toContain('provider-secret');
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
