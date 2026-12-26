import { describe, expect, it, vi } from 'vitest';
import {
  connectWorkspacePreviewLifecycle,
  workspacePreviewCheckpoint,
} from '@/features/workspace-preview/lifecycle/connectWorkspacePreviewLifecycle';
import type { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';

function fixture(visibilityState: DocumentVisibilityState = 'visible') {
  let publishRevision: (() => void) | undefined;
  let revision = 'r1';
  const unsubscribe = vi.fn();
  const workspace = {
    subscribeRevision: vi.fn((listener: () => void) => {
      publishRevision = listener;
      return unsubscribe;
    }),
    getRevision: vi.fn(() => revision),
    captureSnapshot: vi.fn(() => ({
      workspaceId: 'workspace-1',
      update: new Uint8Array([1, 2, 3]),
      revision: 'r1',
    })),
    getUserPages: vi.fn(() => [{ id: 'page-1' }, { id: 'page-2' }]),
  };
  const scheduler = {
    documentChanged: vi.fn(),
    setCaptureAllowed: vi.fn(),
    flushBestEffort: vi.fn(() => Promise.resolve()),
    dispose: vi.fn(),
  };
  const document = new EventTarget() as Document;
  Object.defineProperty(document, 'visibilityState', {
    value: visibilityState,
    configurable: true,
    writable: true,
  });
  const window = new EventTarget() as Window;

  return {
    workspace,
    scheduler,
    document,
    window,
    unsubscribe,
    publish: (next: string) => {
      revision = next;
      publishRevision?.();
    },
    setVisibility(next: DocumentVisibilityState) {
      Object.defineProperty(document, 'visibilityState', {
        value: next,
        configurable: true,
        writable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    connect: () =>
      connectWorkspacePreviewLifecycle({
        workspace: workspace as never,
        scheduler: scheduler as unknown as WorkspacePreviewCheckpointScheduler,
        document,
        window,
      }),
  };
}

describe('workspacePreviewCheckpoint', () => {
  it('does not request a full replica of a large file on hide or close', () => {
    const f = fixture();
    Object.assign(f.workspace, {
      backend: 'yjs',
      getPages: () => [{ yNodes: { size: 100_000 } }],
    });
    const disconnect = f.connect();
    f.setVisibility('hidden');
    f.window.dispatchEvent(new Event('pagehide'));
    disconnect();
    expect(f.scheduler.flushBestEffort).not.toHaveBeenCalled();
    expect(f.scheduler.documentChanged).not.toHaveBeenCalled();
    expect(f.scheduler.dispose).toHaveBeenCalledOnce();
  });

  it('pairs captured bytes only with an existing user page', () => {
    const f = fixture();

    expect(workspacePreviewCheckpoint(f.workspace as never)).toEqual({
      snapshot: {
        workspaceId: 'workspace-1',
        update: new Uint8Array([1, 2, 3]),
        revision: 'r1',
      },
      firstPageId: 'page-1',
    });

    f.workspace.getUserPages.mockReturnValue([]);

    expect(
      workspacePreviewCheckpoint(f.workspace as never).firstPageId,
    ).toBeNull();
  });
});

describe('connectWorkspacePreviewLifecycle', () => {
  it('schedules the initial revision, then forwards only the settled revision once per task', async () => {
    const f = fixture();
    f.connect();

    expect(f.workspace.subscribeRevision).toHaveBeenCalledOnce();
    expect(f.workspace.getRevision).toHaveBeenCalledOnce();
    expect(f.scheduler.documentChanged).toHaveBeenCalledExactlyOnceWith('r1');

    f.publish('r2');
    f.publish('r3');
    expect(f.workspace.getRevision).toHaveBeenCalledOnce();
    await Promise.resolve();
    f.publish('r4');
    await Promise.resolve();

    expect(f.scheduler.documentChanged).toHaveBeenNthCalledWith(2, 'r3');
    expect(f.scheduler.documentChanged).toHaveBeenNthCalledWith(3, 'r4');
    expect(f.scheduler.documentChanged).toHaveBeenCalledTimes(3);
    // Observation runs per keystroke and per layout frame; serializing the
    // document there is what the scheduler's capture step is for.
    expect(f.workspace.captureSnapshot).not.toHaveBeenCalled();
  });

  it('allows background bakes and still flushes if pagehide follows visibilitychange', () => {
    // A bake serializes, rebuilds and renders the whole document on the
    // editor's thread; the card it feeds is only seen outside the editor.
    const f = fixture('visible');
    f.connect();

    expect(f.scheduler.setCaptureAllowed).toHaveBeenNthCalledWith(1, false);

    f.setVisibility('hidden');
    expect(f.scheduler.setCaptureAllowed).toHaveBeenNthCalledWith(2, true);

    f.setVisibility('visible');
    expect(f.scheduler.setCaptureAllowed).toHaveBeenNthCalledWith(3, false);

    f.setVisibility('hidden');
    expect(f.scheduler.setCaptureAllowed).toHaveBeenNthCalledWith(4, true);

    f.window.dispatchEvent(new Event('pagehide'));

    expect(f.scheduler.flushBestEffort).toHaveBeenCalledOnce();
    expect(f.scheduler.dispose).not.toHaveBeenCalled();
  });

  it('detaches every listener once and disposes the scheduler', async () => {
    const f = fixture();
    const disconnect = f.connect();

    f.publish('r2');
    disconnect();
    await Promise.resolve();
    expect(f.scheduler.documentChanged).toHaveBeenCalledOnce();
    disconnect();

    expect(f.unsubscribe).toHaveBeenCalledOnce();
    expect(f.scheduler.dispose).toHaveBeenCalledOnce();
    expect(f.scheduler.flushBestEffort).toHaveBeenCalledOnce();

    f.setVisibility('hidden');
    f.window.dispatchEvent(new Event('pagehide'));
    expect(f.scheduler.setCaptureAllowed).toHaveBeenCalledOnce();
    expect(f.scheduler.flushBestEffort).toHaveBeenCalledOnce();
  });
});
