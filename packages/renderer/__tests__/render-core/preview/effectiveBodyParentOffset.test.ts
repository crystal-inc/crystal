import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { effectiveBodyParentOffset } from '../../../src/render-core/preview/effectiveBodyParentOffset';

/**
 * The bridge subtracts this offset to convert a WORLD override into render-core's
 * local frame. render-core's serializer upserts the body under its EFFECTIVE parent
 * (the LocalScene reparent target), so this offset MUST follow the effective parent,
 * not the committed one — else a drag-into-frame lands the body a frame-offset away.
 */
describe('effectiveBodyParentOffset', () => {
  function setup() {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 360, y: 120, width: 320, height: 320, rotation: 0 },
    });
    frame.id = 'frame';
    const rect = createNode('rect', {
      transform: { x: 80, y: 80, width: 80, height: 80, rotation: 0 },
    });
    rect.id = 'rect';
    graph.addNode(frame, null);
    graph.addNode(rect, null); // committed at root
    const localScene = new LocalScene(graph);
    return { graph, localScene };
  }

  it('no reparent → the committed parent (root) offset {0,0}', () => {
    const { graph, localScene } = setup();
    expect(effectiveBodyParentOffset(graph, localScene, 'rect')).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('reparent-previewed INTO a frame → the FRAME world offset (not committed root)', () => {
    const { graph, localScene } = setup();
    localScene.forOwner('test').reparent('rect', 'frame'); // drag-into-frame preview claim
    // The serializer mirrors the body under 'frame', so its parent offset is the
    // frame's world origin (360,120) — NOT root (0,0). Using root here is the bug
    // that pushed the body a frame-offset off-screen.
    expect(effectiveBodyParentOffset(graph, localScene, 'rect')).toEqual({
      x: 360,
      y: 120,
      // The frame's full world affine rides along, so a drag can map its world
      // target into the frame's axes rather than only subtracting its origin.
      worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 360, ty: 120 },
    });
  });

  it('reparent-previewed OUT to root (null) → {0,0} (symmetric)', () => {
    const { graph, localScene } = setup();
    // Start committed inside the frame, preview a move OUT to root.
    graph.moveNode('rect', 'frame');
    localScene.forOwner('test').reparent('rect', null);
    expect(effectiveBodyParentOffset(graph, localScene, 'rect')).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('unknown node → {0,0} (defensive)', () => {
    const { graph, localScene } = setup();
    expect(effectiveBodyParentOffset(graph, localScene, 'nope')).toEqual({
      x: 0,
      y: 0,
    });
  });
});
