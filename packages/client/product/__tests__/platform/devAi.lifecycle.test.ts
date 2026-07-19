import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  installAi: vi.fn(),
  runExperiment: vi.fn(),
  stopExperiment: vi.fn(),
  listActiveRuns: vi.fn(),
}));

vi.mock('@repo/ai/experiments', () => ({}));
vi.mock('@repo/ai', () => ({ installAi: mocks.installAi }));
vi.mock('@repo/ai/runtime', () => ({
  commandRegistry: { emit: vi.fn() },
  runExperiment: mocks.runExperiment,
  stopExperiment: mocks.stopExperiment,
  listActiveRuns: mocks.listActiveRuns,
}));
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

import { startDevAi } from '@/dev/DevAi';

describe('startDevAi lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listActiveRuns.mockReturnValue([]);
  });

  it('does not install or start after the workspace has already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await startDevAi({} as never, controller.signal);

    expect(mocks.installAi).not.toHaveBeenCalled();
    expect(mocks.runExperiment).not.toHaveBeenCalled();
  });

  it('stops a run and disposes its install when abort wins the startup race', async () => {
    let resolveRun!: (runId: string) => void;
    const run = new Promise<string>((resolve) => {
      resolveRun = resolve;
    });
    const dispose = vi.fn();
    mocks.installAi.mockReturnValue({ dispose });
    mocks.runExperiment.mockReturnValue(run);
    const controller = new AbortController();

    const starting = startDevAi({} as never, controller.signal);
    await vi.waitFor(() => expect(mocks.runExperiment).toHaveBeenCalledOnce());
    controller.abort();
    resolveRun('late-run');
    await starting;

    expect(mocks.stopExperiment).toHaveBeenCalledOnce();
    expect(mocks.stopExperiment).toHaveBeenCalledWith('autocomplete');
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('scopes cleanup so a superseded StrictMode mount cannot stop the winner', async () => {
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    mocks.installAi
      .mockReturnValueOnce({ dispose: firstDispose })
      .mockReturnValueOnce({ dispose: secondDispose });
    mocks.runExperiment
      .mockResolvedValueOnce('first-run')
      .mockResolvedValueOnce('second-run');
    const first = new AbortController();
    const second = new AbortController();

    await startDevAi({} as never, first.signal);
    await startDevAi({} as never, second.signal);
    mocks.stopExperiment.mockClear();

    first.abort();
    expect(mocks.stopExperiment).not.toHaveBeenCalled();
    expect(secondDispose).not.toHaveBeenCalled();

    second.abort();
    expect(mocks.stopExperiment).toHaveBeenCalledOnce();
    expect(mocks.stopExperiment).toHaveBeenCalledWith('second-run');
    expect(secondDispose).toHaveBeenCalledOnce();
  });

  it('reports and exits when the previous runtime entry misses the replacement deadline', async () => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.listActiveRuns.mockReturnValue([{ experimentId: 'autocomplete' }]);
    try {
      const starting = startDevAi({} as never, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(5_000);
      await starting;

      expect(mocks.installAi).not.toHaveBeenCalled();
      expect(mocks.runExperiment).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalledWith(
        '[autocomplete] failed to start:',
        expect.objectContaining({ message: expect.stringContaining('timed out') }),
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      consoleError.mockRestore();
      vi.useRealTimers();
    }
  });
});
