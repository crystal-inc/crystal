import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { materializeSceneGeometry } from '@repo/renderer';
import {
  reorderLayers,
  type LayerOrderDirection,
} from '@/features/editor/core/operations/reorderLayers';
import { openEditorDoc } from '../../../_editorDoc';

let fixture: Awaited<ReturnType<typeof openEditorDoc>>;
beforeEach(async () => {
  fixture = await openEditorDoc('layer-order');
});
afterEach(() => {
  fixture.cleanup();
});
function add(ids: readonly string[], parentId: string | null = null) {
  for (const id of ids)
    fixture.graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { x: 10, y: 20, width: 40, height: 30 },
        }),
        id,
      },
      parentId,
    );
}

describe('reorderLayers', () => {
  it.each([
    ['front', ['a', 'c', 'e', 'f', 'b', 'd']],
    ['back', ['b', 'd', 'a', 'c', 'e', 'f']],
    ['forward', ['a', 'c', 'b', 'e', 'd', 'f']],
    ['backward', ['b', 'a', 'd', 'c', 'e', 'f']],
  ] satisfies [LayerOrderDirection, string[]][])(
    'moves a disjoint selection %s without changing its relative order',
    async (direction, expected) => {
      add(['a', 'b', 'c', 'd', 'e', 'f']);
      const result = await reorderLayers({ nodeIds: ['d', 'b'], direction });
      expect(result.ok).toBe(true);
      expect(fixture.graph.getRootIds()).toEqual(expected);
      for (const id of ['b', 'd'])
        expect(fixture.graph.getNode(id)!.components.transform).toMatchObject({
          x: 10,
          y: 20,
          width: 40,
          height: 30,
        });
    },
  );

  it.each([
    ['forward', ['a', 'd', 'b', 'c', 'e']],
    ['backward', ['b', 'c', 'a', 'd', 'e']],
  ] satisfies [LayerOrderDirection, string[]][])(
    'moves adjacent selected siblings one step %s as a stable block',
    async (direction, expected) => {
      add(['a', 'b', 'c', 'd', 'e']);
      await reorderLayers({ nodeIds: ['c', 'b'], direction });
      expect(fixture.graph.getRootIds()).toEqual(expected);
    },
  );

  it('reorders each parent independently in one undo step and restores it on undo/redo', async () => {
    const { graph, doc } = fixture;
    for (const id of ['p', 'q'])
      graph.addNode({ ...createTestNode('frame'), id });
    add(['a', 'b', 'c'], 'p');
    add(['d', 'e', 'f'], 'q');
    const baseline = doc.undo.undoStackLength;
    await reorderLayers({ nodeIds: ['a', 'd'], direction: 'front' });
    expect(graph.getChildIds('p')).toEqual(['b', 'c', 'a']);
    expect(graph.getChildIds('q')).toEqual(['e', 'f', 'd']);
    expect(graph.getRootIds()).toEqual(['p', 'q']);
    expect(graph.getNode('a')!.parentId).toBe('p');
    expect(graph.getNode('d')!.parentId).toBe('q');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    doc.undo.undo();
    expect(graph.getChildIds('p')).toEqual(['a', 'b', 'c']);
    expect(graph.getChildIds('q')).toEqual(['d', 'e', 'f']);
    doc.undo.redo();
    expect(graph.getChildIds('p')).toEqual(['b', 'c', 'a']);
    expect(graph.getChildIds('q')).toEqual(['e', 'f', 'd']);
  });

  it.each(['front', 'back', 'forward', 'backward'] as const)(
    'does not add history when every sibling is selected (%s)',
    async (direction) => {
      add(['a', 'b', 'c']);
      const baseline = fixture.doc.undo.undoStackLength;
      await reorderLayers({ nodeIds: ['c', 'a', 'b'], direction });
      expect(fixture.graph.getRootIds()).toEqual(['a', 'b', 'c']);
      expect(fixture.doc.undo.undoStackLength).toBe(baseline);
    },
  );

  it('does not change the internal order of a selected ancestor', async () => {
    fixture.graph.addNode({ ...createTestNode('frame'), id: 'p' });
    add(['a', 'b'], 'p');
    add(['other']);
    await reorderLayers({ nodeIds: ['a', 'p'], direction: 'front' });
    expect(fixture.graph.getRootIds()).toEqual(['other', 'p']);
    expect(fixture.graph.getChildIds('p')).toEqual(['a', 'b']);
  });

  it('does not absorb overlapping siblings when changing a section order', async () => {
    fixture.graph.addNode({
      ...createTestNode('section', {
        transform: { x: 0, y: 0, width: 500, height: 500 },
      }),
      id: 'section',
    });
    add(['outside']);
    await reorderLayers({ nodeIds: ['section'], direction: 'front' });
    expect(fixture.graph.getRootIds()).toEqual(['outside', 'section']);
    expect(fixture.graph.getNode('outside')!.parentId).toBeNull();
  });

  it('respects locked selection and does not create an undo step', async () => {
    add(['a', 'b', 'c']);
    fixture.graph.updateComponent('b', 'appearance', { locked: true });
    const baseline = fixture.doc.undo.undoStackLength;
    await reorderLayers({ nodeIds: ['b'], direction: 'front' });
    expect(fixture.graph.getRootIds()).toEqual(['a', 'b', 'c']);
    expect(fixture.doc.undo.undoStackLength).toBe(baseline);
  });

  it('updates auto layout from the reordered children in the same undo action', async () => {
    const { graph, doc } = fixture;
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 100 },
        children: {
          clipContent: false,
          flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
        },
      }),
      id: 'flow',
    });
    add(['a', 'b', 'c'], 'flow');
    materializeSceneGeometry(graph, ['flow']);
    const originalX = graph.getNode('a')!.components.transform.x;
    await reorderLayers({ nodeIds: ['a'], direction: 'front' });
    expect(graph.getChildIds('flow')).toEqual(['b', 'c', 'a']);
    expect(graph.getNode('a')!.components.transform.x).toBeGreaterThan(
      graph.getNode('c')!.components.transform.x,
    );
    doc.undo.undo();
    expect(graph.getChildIds('flow')).toEqual(['a', 'b', 'c']);
    expect(graph.getNode('a')!.components.transform.x).toBe(originalX);
  });
});
