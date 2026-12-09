import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import {
  materializeSceneGeometry,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { alternatingLayoutScene } from '../_alternatingLayoutScene';

/**
 * A layout that never settles must not veto an unrelated authored edit inside
 * it. The edit lands; the island keeps the geometry it already stores — what
 * frames and the render wire show for it too.
 */
describe('committing an edit inside a layout that never settles', () => {
  const editStroke = () => {
    const { graph, ids } = alternatingLayoutScene();
    const itemId = ids[2]!;
    const before = new Map(
      ids.map((id) => [id, graph.getNode(id)!.components.transform]),
    );
    graph.insertCollectionItem(itemId, 'strokes', {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: uniformValue(10),
      opacity: 1,
      position: 'center',
      visible: true,
    });
    return { graph, ids, itemId, before };
  };

  it('lands through the shared commit path with the stored geometry kept', () => {
    const { graph, ids, itemId, before } = editStroke();
    const result = materializeSceneGeometry(graph, [itemId]);
    // Period two: the projection recognises the repeat as a cycle.
    expect(result.diagnostics.map(({ kind }) => kind)).toEqual(['cycle']);
    expect(result.patches.size).toBe(0);
    for (const id of ids)
      expect(graph.getNode(id)!.components.transform).toEqual(before.get(id));
    expect(
      graph.getNode(itemId)!.components.strokes!.strokes[0]!.weight,
    ).toEqual(uniformValue(10));
  });

  it('lands through the geometry system a view commits with', () => {
    const { graph, ids, itemId, before } = editStroke();
    expect(() =>
      new SceneGeometrySystem().materialize(graph, [itemId]),
    ).not.toThrow();
    for (const id of ids)
      expect(graph.getNode(id)!.components.transform).toEqual(before.get(id));
  });
});
