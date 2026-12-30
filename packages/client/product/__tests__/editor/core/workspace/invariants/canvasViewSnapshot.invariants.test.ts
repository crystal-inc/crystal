import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  captureCanvasViewSnapshot,
  decodeCanvasViewSnapshot,
} from '@/features/editor/core/workspace/canvasViewSnapshot';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';

const camera = fc.record({
  x: fc.double({ min: -100000, max: 100000, noNaN: true }),
  y: fc.double({ min: -100000, max: 100000, noNaN: true }),
  scale: fc.double({ min: 0.001, max: 100, noNaN: true }),
});

it.prop([camera])(
  'roundtrips the public view snapshot of a real canonical Page without changing its content',
  async (viewport) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const page = doc.getPages()[0]!;
    const shape = createNode('rect');
    page.sceneGraph.addNode(shape);
    const stored = page.sceneGraph.getNode(shape.id)!;
    const owned = createPageCanvasSession(
      doc,
      page,
      {
        viewId: 'detail',
        paneId: 'side',
        resource: { kind: 'canvas', key: doc.id },
      },
      () => true,
    );
    try {
      owned.session.binding.state.viewport.getState().setViewport(viewport);
      owned.session.binding.state.selection
        .getState()
        .setSelection([nodeSceneTarget(shape.id)]);
      const snapshot = captureCanvasViewSnapshot(owned.session);
      const decoded = decodeCanvasViewSnapshot(
        JSON.parse(JSON.stringify(snapshot)),
        doc.id,
        page.id,
      );
      expect(decoded).toMatchObject({
        workspaceId: doc.id,
        pageId: page.id,
        selection: snapshot.selection,
      });
      // The camera the view shows, on whole device pixels, is the one to come back to.
      const shown = owned.session.binding.state.viewport.getState();
      expect(Math.abs(shown.x - viewport.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(shown.y - viewport.y)).toBeLessThanOrEqual(0.5);
      expect(shown.scale).toBe(viewport.scale);
      // JSON has no signed zero; camera coordinates preserve numeric (not bitwise) identity.
      expect(decoded?.camera.x === shown.x).toBe(true);
      expect(decoded?.camera.y === shown.y).toBe(true);
      expect(decoded?.camera.scale === shown.scale).toBe(true);
      expect(page.sceneGraph.getNode(shape.id)).toEqual(stored);
      expect(stored).toMatchObject(shape);
      expect(
        decodeCanvasViewSnapshot(snapshot, `${doc.id}-different`, page.id),
      ).toBeUndefined();
      expect(
        decodeCanvasViewSnapshot(snapshot, doc.id, `${page.id}-different`),
      ).toBeUndefined();
    } finally {
      owned.close();
      await doc.destroy();
    }
  },
);
