import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../../src/scene/SceneGraph';
import { readStoredLayoutGrids } from '../../../src/scene/compatibility/layoutGrids/index';
import type { LayoutGrid } from '../../../src/nodes/types';
import { createNode } from '../../../src/nodes/factory';
import type { InstancePropertyOverride } from '../../../src/scene/componentIdentity';
import { createStandaloneSceneGraph } from '../../../src/testing';

const complete = {
  pattern: 'columns',
  visible: true,
  color: { r: 0, g: 0, b: 1, a: 0.5 },
  count: 4,
  size: 20,
  gutter: 8,
  margin: 10,
  alignment: 'center',
} as const satisfies LayoutGrid;
const RED = { r: 1, g: 0, b: 0, a: 0.1 };

/** Rows exactly as releases up to 1.0.14 stored them from a `.crystal` write. */
function readBack(rows: readonly unknown[]) {
  const graph = createStandaloneSceneGraph();
  const node = createNode('frame', {
    layoutGrids: { grids: rows as LayoutGrid[] },
  });
  graph.addNode(node);
  return { graph, id: node.id };
}

describe('layout grids stored by earlier releases', () => {
  it.each<[string, unknown, unknown]>([
    ['no colour', { ...complete, color: undefined }, RED],
    ['a null colour', { ...complete, color: null }, RED],
    ['an empty colour', { ...complete, color: {} }, RED],
    [
      'a CSS colour',
      { ...complete, color: '#00ff00' },
      { r: 0, g: 1, b: 0, a: 1 },
    ],
    [
      'no alpha',
      { ...complete, color: { r: 0, g: 1, b: 0 } },
      { r: 0, g: 1, b: 0, a: 1 },
    ],
  ])('reads a grid with %s as one that can be drawn', (_, row, color) => {
    const { graph, id } = readBack([row]);
    expect(graph.getNode(id)?.components.layoutGrids?.grids).toEqual([
      { ...complete, color },
    ]);
  });

  it('fills missing numbers and alignment, and keeps a grid hidden that never said it was visible', () => {
    const { graph, id } = readBack([{ pattern: 'rows' }]);
    expect(graph.getNode(id)?.components.layoutGrids?.grids).toEqual([
      {
        pattern: 'rows',
        visible: false,
        color: RED,
        count: 0,
        size: 0,
        gutter: 0,
        margin: 0,
        alignment: 'stretch',
      },
    ]);
  });

  it('leaves out a row with no known pattern and keeps the others', () => {
    const { graph, id } = readBack([
      { ...complete, pattern: undefined },
      complete,
    ]);
    expect(graph.getNode(id)?.components.layoutGrids?.grids).toEqual([
      complete,
    ]);
  });

  it('hands on a complete grid untouched', () => {
    const stored = readStoredLayoutGrids([complete]);
    expect(stored[0]).toBe(complete);
  });

  it('stores an edited grid complete, and undo and redo still read complete grids', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const origin = Symbol('test');
    const graph = new SceneGraph(doc, nodes, origin);
    const node = createNode('frame', {
      layoutGrids: {
        grids: [{ ...complete, color: undefined }, complete] as LayoutGrid[],
      },
    });
    graph.addNode(node);
    const grids = () => graph.getNode(node.id)?.components.layoutGrids?.grids;
    const before = [{ ...complete, color: RED }, complete];
    const after = [{ ...complete, color: RED, count: 6 }, complete];
    const undo = new Y.UndoManager(nodes, {
      trackedOrigins: new Set([origin]),
    });

    graph.updateComponent(node.id, 'layoutGrids', { grids: after });
    expect(grids()).toEqual(after);
    expect(JSON.stringify(nodes.get(node.id)!.toJSON())).toContain(
      JSON.stringify(after[0]),
    );
    undo.undo();
    expect(grids()).toEqual(before);
    undo.redo();
    expect(grids()).toEqual(after);
  });

  it('completes a grid carried by an instance override', () => {
    const graph = createStandaloneSceneGraph();
    const override = {
      layerPath: [],
      property: {
        kind: 'component-field',
        component: 'layoutGrids',
        path: ['grids'],
      },
      value: { kind: 'value', value: [{ ...complete, color: undefined }] },
    } as unknown as InstancePropertyOverride;
    const node = createNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: { properties: [override] },
    });
    graph.addNode(node);
    expect(
      graph.getNode(node.id)?.components.instanceOverrides?.properties,
    ).toEqual([
      {
        ...override,
        value: { kind: 'value', value: [{ ...complete, color: RED }] },
      },
    ]);
  });
});
