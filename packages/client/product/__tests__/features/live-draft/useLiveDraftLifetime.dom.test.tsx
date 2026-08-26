import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  SpecializedWorkExecutorCapability,
  SpecializedWorkScopeOpenedEvent,
} from '@repo/api-contracts/specialized-work';
import { useLiveDraft } from '@/features/live-draft/useLiveDraft';
import type { LiveDraftDependenciesV1 } from '@/features/live-draft/liveDraftRun';

const runtime = vi.hoisted(() => {
  const idle = { kind: 'idle' as const };
  return {
    lifetimeSignal: null as AbortSignal | null,
    run: {
      subscribe: vi.fn(() => () => undefined),
      getState: vi.fn(() => idle),
      finish: vi.fn(),
      cancel: vi.fn(),
      reset: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    host: {
      invoke: vi.fn(),
      ownsInvocation: vi.fn(() => false),
      acknowledge: vi.fn(() => null),
      terminate: vi.fn(() => false),
      dispose: vi.fn(),
    },
    connect: vi.fn(
      async (
        _opened: unknown,
        _executor: unknown,
        _signal: AbortSignal,
        options: { lifetime: AbortSignal },
      ) => {
        runtime.lifetimeSignal = options.lifetime;
        await new Promise<void>((resolve) =>
          options.lifetime.addEventListener('abort', () => resolve(), {
            once: true,
          }),
        );
      },
    ),
  };
});

vi.mock('@/features/live-draft/liveDraftRun', () => ({
  createLiveDraftRun: () => runtime.run,
}));

vi.mock('@/features/live-draft/canvasWorkHost', () => ({
  createCanvasWorkHost: () => runtime.host,
}));

vi.mock('@/features/live-draft/specializedWorkClient', () => ({
  runSpecializedWorkClient: runtime.connect,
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

const dependencies: LiveDraftDependenciesV1 = {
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
  getLocalScene: () => null,
  getCommitTarget: () => null,
  getSlotPlacement: () => ({ x: 0, y: 0, width: 960 }),
  applyCandidate: async () => [],
  select: () => undefined,
  focus: () => undefined,
  focusBounds: () => undefined,
};

function RuntimeOwner() {
  const [showPresentation, setShowPresentation] = useState(true);
  const draft = useLiveDraft(dependencies);

  return (
    <>
      <button
        type='button'
        onClick={() =>
          void draft.connectSpecializedWorkScope(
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
  runtime.lifetimeSignal = null;
  vi.clearAllMocks();
});

describe('useLiveDraft runtime ownership', () => {
  it('survives presentation unmount and disconnects only with its runtime owner', async () => {
    const user = userEvent.setup();
    const view = render(<RuntimeOwner />);

    await user.click(screen.getByRole('button', { name: 'Connect runtime' }));
    await waitFor(() => expect(runtime.connect).toHaveBeenCalledOnce());
    const lifetimeSignal = runtime.lifetimeSignal;
    expect(lifetimeSignal?.aborted).toBe(false);

    await user.click(
      screen.getByRole('button', { name: 'Toggle presentation' }),
    );
    expect(
      screen.queryByRole('region', { name: 'Agent presentation' }),
    ).toBeNull();
    expect(lifetimeSignal?.aborted).toBe(false);

    view.unmount();

    expect(lifetimeSignal?.aborted).toBe(true);
    expect(runtime.host.dispose).toHaveBeenCalledOnce();
    expect(runtime.run.dispose).toHaveBeenCalledOnce();
  });
});
