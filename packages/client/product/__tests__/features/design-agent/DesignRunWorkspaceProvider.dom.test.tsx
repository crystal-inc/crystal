import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignRunSessionV2 } from '@/features/design-agent/runtime/designRunSession';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  useDesignRunWorkspacePanel,
  type DesignRunProductRuntimeV2,
} from '@/features/design-agent/composition/DesignRunWorkspaceProvider';
import { DesignRunPanel } from '@/features/design-agent/ui/DesignRunPanel';

/** A panel view the way the devtools tab mounts one: from the bound document. */
function PanelView() {
  const panel = useDesignRunWorkspacePanel();
  return panel === null ? (
    <p role='alert'>AI is unavailable in this app.</p>
  ) : (
    <DesignRunPanel {...panel} />
  );
}

function createSession(): DesignRunSessionV2 {
  const state = {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'IDLE' as const,
    requestId: null,
    runId: null,
    viewState: null,
    connectionStatus: null,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 0,
    viewReady: false,
    failure: null,
  };
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(async () => state),
    commandAvailability: () => ({ enabled: false, reason: 'RUN_UNAVAILABLE' }),
    dispatchCommand: vi.fn(),
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  };
}

function createRuntime(session: DesignRunSessionV2): DesignRunProductRuntimeV2 {
  const snapshot = {
    allowedCommands: [],
    evidence: {
      selected: [],
      available: [],
      onSelect: vi.fn(),
      onRemove: vi.fn(),
    },
    review: null,
    reviewArtifacts: null,
    startReadiness: {
      status: 'LOADING' as const,
      message: 'Connecting to AI…',
    },
    onRetryStartPolicy: vi.fn(),
    startOptions: null,
    canonicalSyncStatus: 'UNKNOWN' as const,
  };
  return {
    disposeApplication: vi.fn(async () => {}),
    registry: {
      disposeApplication: vi.fn(async () => {}),
      forDocument: vi.fn(() => session),
    },
    bindDocument: vi.fn(() => ({
      getSnapshot: () => snapshot,
      subscribe: () => () => undefined,
      start: vi.fn(() => true),
    })),
  };
}

function Harness({
  runtime,
  taskId,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2 | null;
  taskId: string;
}>) {
  return (
    <DesignRunApplicationProvider runtime={runtime}>
      <DesignRunWorkspaceProvider
        workspaceId='workspace-1'
        documentId='document-1'
      >
        <PanelView key={taskId} />
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>
  );
}

afterEach(cleanup);

describe('DesignRunWorkspaceProvider', () => {
  it('keeps the current canvas lease when an earlier mount finishes late', async () => {
    const activeViews = new Set<string>();
    const session = createSession();
    session.acquireView = vi.fn(async (id) => {
      activeViews.add(id);
    });
    session.disposeView = vi.fn((id) => {
      activeViews.delete(id);
    });
    const runtime = createRuntime(session);
    const mounted = render(
      <StrictMode>
        <Harness runtime={runtime} taskId='task-1' />
      </StrictMode>,
    );
    await waitFor(() => expect(session.restore).toHaveBeenCalledOnce());
    expect(activeViews.size).toBe(1);
    mounted.unmount();
    expect(activeViews.size).toBe(0);
  });
  it('owns one document session while panel views remount', async () => {
    const session = createSession();
    const runtime = createRuntime(session);
    const view = render(<Harness runtime={runtime} taskId='task-1' />);

    await waitFor(() => {
      expect(session.acquireView).toHaveBeenCalledOnce();
      expect(session.restore).toHaveBeenCalledOnce();
    });
    expect(screen.getByRole('region', { name: 'Design run' })).toBeTruthy();

    view.rerender(<Harness runtime={runtime} taskId='task-2' />);

    expect(runtime.registry.forDocument).toHaveBeenCalledOnce();
    expect(runtime.bindDocument).toHaveBeenCalledOnce();
    expect(session.acquireView).toHaveBeenCalledOnce();
    expect(session.disposeView).not.toHaveBeenCalled();
    expect(session.disposeApplication).not.toHaveBeenCalled();

    view.unmount();
    expect(session.disposeView).toHaveBeenCalledOnce();
    expect(session.disposeApplication).not.toHaveBeenCalled();
  });

  it('fails closed without an authenticated product runtime', () => {
    render(<Harness runtime={null} taskId='task-1' />);

    expect(screen.queryByRole('region', { name: 'Design run' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(
      'AI is unavailable',
    );
  });
});
