import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  installAi: vi.fn(),
}));

vi.mock('@repo/ai/experiments', () => ({}));
vi.mock('@repo/ai', () => ({ installAi: mocks.installAi }));
vi.mock('@repo/ai/devPanel', () => ({ AiDevPanel: () => null }));
vi.mock('@repo/ai/experiments/autocomplete/AutocompleteExperiment', () => ({
  AutocompleteExperiment: () => null,
}));
vi.mock('@repo/ai/experiments/autocomplete/schemas', () => ({
  WorkspacePrefsSchema: { parse: () => ({}) },
}));
vi.mock('@/env', () => ({
  env: {
    VITE_MOONSHOT_API_KEY: undefined,
    VITE_ANTHROPIC_API_KEY: undefined,
    VITE_OPENAI_API_KEY: undefined,
    VITE_GOOGLE_API_KEY: undefined,
  },
}));

import {
  experimentRegistry,
  flow,
  listActiveRuns,
  stopAll,
  type RunContext,
} from '@repo/ai/runtime';
import { startDevAi } from '@/dev/DevAi';

interface Execution {
  runId: string;
  signal: AbortSignal;
}

const controllers: AbortController[] = [];

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.installAi.mockReturnValue({ dispose: vi.fn() });
  stopAll();
  await waitUntil(() => listActiveRuns().length === 0);
  experimentRegistry.unregister('autocomplete');
});

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.abort();
  stopAll();
  await waitUntil(() => listActiveRuns().length === 0);
  experimentRegistry.unregister('autocomplete');
});

describe('startDevAi with the real runtime registry', () => {
  it('waits for the aborted prior entry before starting a distinct live winner', async () => {
    const executions: Execution[] = [];
    let releaseFirstCleanup!: () => void;
    const firstCleanup = new Promise<void>((resolve) => {
      releaseFirstCleanup = resolve;
    });
    experimentRegistry.register(
      flow<void>('autocomplete', {
        run: async (ctx: RunContext) => {
          const executionNumber = executions.push({ runId: ctx.runId, signal: ctx.signal });
          await aborted(ctx.signal);
          if (executionNumber === 1) await firstCleanup;
        },
      }),
    );

    const first = trackedController();
    await startDevAi({} as never, first.signal);
    await waitUntil(() => executions.length === 1);
    const firstRunId = executions[0]!.runId;

    const second = trackedController();
    let secondStarted = false;
    const startingSecond = startDevAi({} as never, second.signal).then(() => {
      secondStarted = true;
    });

    try {
      await waitUntil(() => executions[0]!.signal.aborted);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(secondStarted).toBe(false);
      expect(executions).toHaveLength(1);
      expect(listActiveRuns().map((run) => run.runId)).toEqual([firstRunId]);
    } finally {
      releaseFirstCleanup();
    }
    await startingSecond;
    await waitUntil(() => executions.length === 2);

    expect(executions[1]!.runId).not.toBe(firstRunId);
    expect(executions[1]!.signal.aborted).toBe(false);
    expect(listActiveRuns().map((run) => run.runId)).toEqual([executions[1]!.runId]);

    first.abort();
    expect(executions[1]!.signal.aborted).toBe(false);
    second.abort();
    await waitUntil(() => listActiveRuns().length === 0);
  });
});

function trackedController(): AbortController {
  const controller = new AbortController();
  controllers.push(controller);
  return controller;
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for test condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
