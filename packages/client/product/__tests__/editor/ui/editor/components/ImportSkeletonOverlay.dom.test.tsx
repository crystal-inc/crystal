import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { CanvasAnimationInstance } from '@repo/renderer';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { renderWithDoc } from '@test/_test-utils';
import { trackPendingImport } from '@/features/editor/core/operations/landing/pendingImports';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { ImportSkeletonOverlay } from '@/features/editor/ui/editor/components/ImportSkeletonOverlay';

const tracked: { end(): void }[] = [];
afterEach(() => {
  for (const tracking of tracked.splice(0)) tracking.end();
});

it('drops the veil when the canvas shows no page and rebuilds it when the page returns', async () => {
  const sets: (readonly CanvasAnimationInstance[])[] = [];
  const frame = createNode('frame', {
    transform: { x: 10, y: 20, width: 300, height: 200, rotation: 0 },
  });
  let view!: ReturnType<typeof createPageCanvasSession>;
  const { doc, unmount } = await renderWithDoc(<Veil />, {
    setup(document) {
      const page = document.getPages()[0]!;
      page.sceneGraph.addNode(frame);
      view = createPageCanvasSession(
        document,
        page,
        {
          viewId: 'veil',
          paneId: 'main',
          resource: { kind: 'canvas', key: page.id },
        },
        () => true,
      );
      view.session.attachRenderer(
        {
          id: 'veil-engine',
          canvasAnimations: {
            acquire: () => ({
              set: (instances) => sets.push(instances),
              dispose() {},
            }),
          },
          beginReset: async () => {},
          endReset: () => {},
          resync: () => {},
          settleApplied: async () => true,
        },
        null,
      );
    },
  });
  function Veil() {
    return (
      <CanvasSessionProvider value={view.session}>
        <ImportSkeletonOverlay />
      </CanvasSessionProvider>
    );
  }
  const tracking = trackPendingImport();
  tracked.push(tracking);
  act(() => tracking.update([frame.id], []));
  expect(sets.at(-1)?.length).toBeGreaterThan(0);
  const shown = sets.at(-1)!;

  let release = () => {};
  act(() => {
    release = view.attach();
  });
  // A detached canvas shows no page, so the veil empties.
  act(() => release());
  expect(view.session.binding.state.scene.getState().graph).toBeNull();
  expect(sets.at(-1)).toEqual([]);

  // Reattaching alone, with no import or renderer event, rebuilds the veil.
  const before = sets.length;
  act(() => {
    release = view.attach();
  });
  expect(sets.length).toBeGreaterThan(before);
  expect(sets.at(-1)!.map(({ clipId }) => clipId)).toEqual(
    shown.map(({ clipId }) => clipId),
  );

  release();
  unmount();
  view.close();
  await doc.destroy();
});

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
