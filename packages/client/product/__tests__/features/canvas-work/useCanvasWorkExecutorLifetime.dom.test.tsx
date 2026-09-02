import { useState } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  SpecializedWorkExecutorCapability,
  SpecializedWorkScopeOpenedEvent,
} from '@repo/api-contracts/specialized-work';
import type { CanvasGenerationDependencies } from '@/features/canvas-work/canvasGenerationRun';
import { useCanvasWorkExecutor } from '@/features/canvas-work/useCanvasWorkExecutor';
import { renderWithDoc } from '../../_test-utils';

const apiBoundary = vi.hoisted(() => ({
  connectionSignal: null as AbortSignal | null,
  observe: vi.fn(
    async (_input: unknown, options: { signal: AbortSignal }) => {
      apiBoundary.connectionSignal = options.signal;
      return {
        [Symbol.asyncIterator]() {
          return {
            next: () =>
              new Promise<IteratorResult<never>>((resolve) => {
                const finish = () => resolve({ done: true, value: undefined });
                if (options.signal.aborted) finish();
                else
                  options.signal.addEventListener('abort', finish, {
                    once: true,
                  });
              }),
          };
        },
      } satisfies AsyncIterable<never>;
    },
  ),
  settle: vi.fn(async () => true),
}));

vi.mock('@/shared/api/client', () => ({
  apiClient: {
    specializedWork: {
      observe: apiBoundary.observe,
      settle: apiBoundary.settle,
    },
  },
}));

const opened: SpecializedWorkScopeOpenedEvent = {
  kind: 'specialized-work.scope-opened',
  capability:
    'executor-capability-12345678901234567890' as SpecializedWorkExecutorCapability,
  scope: {
    conversationId: 'conversation-1',
    workspaceId: 'workspace-1',
    rootRunId: 'run-1',
    target: { kind: 'canvas', canvasTargetId: 'page-1' },
  },
};

const dependencies: CanvasGenerationDependencies = {
  gateway: {
    async *generate() {
      yield { kind: 'failed' } as const;
    },
  },
  projection: {
    show: async () => {
      throw new Error('no canvas execution is delivered');
    },
    clear: vi.fn(),
  },
  getCommitTarget: () => null,
  getPlacement: () => ({ x: 0, y: 0, width: 960 }),
  applyCandidate: async () => [],
  select: () => undefined,
  focus: () => undefined,
};

function RuntimeOwner() {
  const [showPresentation, setShowPresentation] = useState(true);
  const canvasWork = useCanvasWorkExecutor(dependencies);

  return (
    <>
      <button
        type='button'
        onClick={() =>
          void canvasWork.connectScope(
            opened,
            new AbortController().signal,
          )
        }
      >
        Connect runtime
      </button>
      <button
        type='button'
        onClick={() => setShowPresentation((current) => !current)}
      >
        Toggle presentation
      </button>
      {showPresentation ? <section aria-label='Agent presentation' /> : null}
    </>
  );
}

afterEach(() => {
  cleanup();
  apiBoundary.connectionSignal = null;
  vi.clearAllMocks();
});

describe('useCanvasWorkExecutor runtime ownership', () => {
  it('survives presentation unmount and disconnects only with its runtime owner', async () => {
    const view = await renderWithDoc(<RuntimeOwner />);

    await view.user.click(
      screen.getByRole('button', { name: 'Connect runtime' }),
    );
    await waitFor(() => expect(apiBoundary.observe).toHaveBeenCalledOnce());
    const connectionSignal = apiBoundary.connectionSignal;
    expect(connectionSignal?.aborted).toBe(false);

    await view.user.click(
      screen.getByRole('button', { name: 'Toggle presentation' }),
    );
    expect(
      screen.queryByRole('region', { name: 'Agent presentation' }),
    ).toBeNull();
    expect(connectionSignal?.aborted).toBe(false);

    view.unmount();

    expect(connectionSignal?.aborted).toBe(true);
    expect(connectionSignal?.reason).toBe('executor-disposed');
    expect(dependencies.projection.clear).toHaveBeenCalledOnce();
  });
});
