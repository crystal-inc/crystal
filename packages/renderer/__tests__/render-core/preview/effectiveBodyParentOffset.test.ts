import { it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { effectiveBodyParentOffset } from '../../../src/render-core/preview/effectiveBodyParentOffset';

/**
 * The bridge converts a WORLD override into render-core's local frame.
 * Its offset follows the effective parent the serializer draws, even when
 * the preview moves the body out of its committed parent.
 */
it('uses the effective parent offset when the body previews in both directions', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const frame = createNode('frame', {
      transform: { x: 360, y: 120, width: 320, height: 320, rotation: 0 },
    });
    frame.id = 'frame';
    const rect = createNode('rect', {
      transform: { x: 80, y: 80, width: 80, height: 80, rotation: 0 },
    });
    rect.id = 'rect';
    graph.addNode(frame, null);
    graph.addNode(rect, null);

    const entering = new LocalScene(graph);
    expect(effectiveBodyParentOffset(graph, entering, 'nope')).toEqual({
      x: 0,
      y: 0,
    });
    expect(effectiveBodyParentOffset(graph, entering, 'rect')).toEqual({
      x: 0,
      y: 0,
    });

    const preview = entering.forOwner('test');
    preview.reparent('rect', 'frame');
    expect(effectiveBodyParentOffset(graph, entering, 'rect')).toEqual({
      x: 360,
      y: 120,
      // Rendering needs the full affine, even though this frame is unturned.
      worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 360, ty: 120 },
    });
    preview.clear();

    graph.moveNode('rect', 'frame');
    expect(graph.getNode('rect')?.parentId).toBe('frame');
    const leaving = new LocalScene(graph);
    leaving.forOwner('test').reparent('rect', null);
    expect(effectiveBodyParentOffset(graph, leaving, 'rect')).toEqual({
      x: 0,
      y: 0,
    });
  } finally {
    graph.destroy();
  }
});
