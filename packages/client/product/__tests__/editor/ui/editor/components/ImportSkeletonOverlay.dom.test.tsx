import { act } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { CanvasAnimationInstance } from '@repo/renderer';
import { renderWithDoc } from '@test/_test-utils';
import { trackPendingImport } from '@/features/editor/core/operations/landing/pendingImports';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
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
  // A detached canvas used to throw from the veil's page read.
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
