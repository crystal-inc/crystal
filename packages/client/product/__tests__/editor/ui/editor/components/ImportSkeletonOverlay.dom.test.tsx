import { act, cleanup, render } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import type { CanvasAnimationInstance } from '@repo/renderer';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { expect, it, vi } from 'vitest';
import { trackPendingImport } from '@/features/editor/core/operations/landing/pendingImports';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { ImportSkeletonOverlay } from '@/features/editor/ui/editor/components/ImportSkeletonOverlay';

it('clears the import veil when a Side scene detaches before the overlay unmounts', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'side-import-veil' });
  const page = doc.getPage(doc.addPage('Reference'))!;
  const frame = createNode('frame', {
    transform: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
  });
  page.sceneGraph.addNode(frame);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'side-import-veil',
      paneId: 'side',
      resource: { kind: 'canvas', key: page.id },
    },
    () => true,
  );
  const releaseScene = view.attach();
  const set = vi.fn<(instances: readonly CanvasAnimationInstance[]) => void>();
  const releaseRenderer = view.session.attachRenderer(
    {
      id: 'side-renderer',
      canvasAnimations: {
        supportsInstanceTransitions: true,
        acquire: () => ({ set, dispose() {} }),
      },
      async beginReset() {},
      endReset() {},
      resync() {},
      async settleApplied() {
        return true;
      },
    },
    null,
  );
  const pending = trackPendingImport();
  try {
    pending.update([frame.id], []);
    render(
      <WorkspaceDocProvider value={doc}>
        <CanvasSessionProvider value={view.session}>
          <ImportSkeletonOverlay />
        </CanvasSessionProvider>
      </WorkspaceDocProvider>,
    );
    expect(set.mock.lastCall?.[0]).toMatchObject([
      { followNodeId: frame.id, placement: { kind: 'world' } },
    ]);
    act(() => pending.end());
    expect(set.mock.lastCall?.[0]).toMatchObject([
      { followNodeId: frame.id, tintFade: { opacity: 1 } },
    ]);

    act(releaseScene);

    expect(set.mock.lastCall?.[0]).toEqual([]);
    expect(() => view.session.binding.getGraph()).toThrow(
      'Canvas session has no attached scene',
    );
  } finally {
    cleanup();
    pending.end();
    releaseRenderer();
    releaseScene();
    view.close();
    await doc.destroy();
  }
});
