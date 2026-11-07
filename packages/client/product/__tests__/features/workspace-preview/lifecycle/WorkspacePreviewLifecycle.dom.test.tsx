import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { WorkspacePreviewRuntimeContext } from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import type { WorkspacePreviewRuntime } from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import { WorkspacePreviewLifecycle } from '@/features/workspace-preview/lifecycle/WorkspacePreviewLifecycle';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';
import { WORKSPACE_PREVIEW_IDLE_MS } from '@/features/workspace-preview/config';
import type { WorkspacePreviewGenerator } from '@/features/workspace-preview/generation/types';

const snapshot = {
  workspaceId: 'workspace-1',
  update: new Uint8Array([7]),
  revision: 'captured-at-capture-time',
};

function fakeWorkspace() {
  const detachRevision = vi.fn();
  let revisionListener: ((revision: string) => void) | undefined;

  return {
    detachRevision,
    observe: (revision: string) => revisionListener?.(revision),
    isObserved: () => revisionListener !== undefined,
    workspace: {
      captureSnapshot: () => snapshot,
      getPages: () => [
        { id: 'workspace-1/first' },
        { id: 'workspace-1/second' },
      ],
      getRevision: () => 'initial-revision',
      subscribeRevision: (listener: (revision: string) => void) => {
        revisionListener = listener;
        return detachRevision;
      },
    } as unknown as Parameters<
      typeof WorkspacePreviewLifecycle
    >[0]['workspace'],
  };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    configurable: true,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function runtime(
  generator: WorkspacePreviewGenerator | null,
): WorkspacePreviewRuntime {
  return { generator } as unknown as WorkspacePreviewRuntime;
}

function renderLifecycle(
  value: WorkspacePreviewRuntime,
  workspace: ReturnType<typeof fakeWorkspace>['workspace'],
) {
  return render(
    <WorkspacePreviewRuntimeContext value={{ status: 'ready', value }}>
      <WorkspacePreviewLifecycle workspace={workspace} />
    </WorkspacePreviewRuntimeContext>,
  );
}

afterEach(() => {
  cleanup();
  setVisibility('visible');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('WorkspacePreviewLifecycle', () => {
  let generator: WorkspacePreviewGenerator;

  beforeEach(() => {
    setVisibility('visible');
    generator = {
      generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
      repair: vi.fn(async () => undefined),
    } as unknown as WorkspacePreviewGenerator;
  });

  it('checkpoints the document it is mounted for and flushes before disposal', async () => {
    vi.useFakeTimers();
    const flush = vi.spyOn(
      WorkspacePreviewCheckpointScheduler.prototype,
      'flushBestEffort',
    );
    const dispose = vi.spyOn(
      WorkspacePreviewCheckpointScheduler.prototype,
      'dispose',
    );
    const doc = fakeWorkspace();
    const view = renderLifecycle(runtime(generator), doc.workspace);

    expect(doc.isObserved()).toBe(true);

    act(() => {
      doc.observe('observed-revision');
      vi.advanceTimersByTime(WORKSPACE_PREVIEW_IDLE_MS * 3);
    });

    // While the editor is on screen nothing is baked, however long it idles:
    // a bake serializes, rebuilds and renders the whole document on the
    // editor's thread, and the card it feeds is only seen outside the editor.
    expect(generator.generateSnapshot).not.toHaveBeenCalled();

    act(() => {
      setVisibility('hidden');
      vi.advanceTimersByTime(WORKSPACE_PREVIEW_IDLE_MS);
    });

    // The observation carries a revision only. What gets rendered is whatever
    // the document holds when the idle window elapses, paired with the first
    // page observed alongside those bytes — never the active page.
    await vi.waitFor(() =>
      expect(generator.generateSnapshot).toHaveBeenCalledWith({
        snapshot,
        firstPageId: 'workspace-1/first',
      }),
    );

    view.unmount();

    expect(doc.detachRevision).toHaveBeenCalledOnce();
    expect(flush).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('captures before an owning passive cleanup destroys the workspace', async () => {
    let destroyed = false;
    const doc = fakeWorkspace();
    const captureSnapshot = doc.workspace.captureSnapshot.bind(doc.workspace);
    doc.workspace.captureSnapshot = () => {
      if (destroyed) throw new Error('workspace destroyed');
      return captureSnapshot();
    };

    function WorkspaceOwner() {
      useMountEffect(() => () => {
        destroyed = true;
      });
      return (
        <WorkspacePreviewRuntimeContext
          value={{ status: 'ready', value: runtime(generator) }}
        >
          <WorkspacePreviewLifecycle workspace={doc.workspace} />
        </WorkspacePreviewRuntimeContext>
      );
    }

    const view = render(<WorkspaceOwner />);
    view.unmount();

    await vi.waitFor(() =>
      expect(generator.generateSnapshot).toHaveBeenCalledWith(
        {
          snapshot,
          firstPageId: 'workspace-1/first',
        },
        { bypassMinInterval: true },
      ),
    );
  });

  it('observes nothing on a host that cannot bake previews', () => {
    const doc = fakeWorkspace();

    renderLifecycle(runtime(null), doc.workspace);

    // Revision plumbing that can never produce a capture is pure cost.
    expect(doc.isObserved()).toBe(false);
  });
});
