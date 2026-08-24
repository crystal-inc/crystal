import { describe, expect, it, vi } from 'vitest';
import { createLiveAgentRun } from '@/features/ai-agent/liveAgentRun';

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createLiveAgentRun', () => {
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
            capabilities: { directInput: true },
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
