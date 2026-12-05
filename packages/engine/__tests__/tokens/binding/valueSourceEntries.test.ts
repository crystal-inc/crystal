import { describe, it, expect } from 'vitest';
import {
  writeValueSourceEntry,
  writeValueSourceEntries,
  clearValueSourceEntry,
  clearValueSourceEntries,
} from '../../../src/tokens/binding/valueSourceEntries';
import type { SceneGraph } from '../../../src/scene';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import { hasComponent } from '../../../src/nodes/guards';
import type { Fill, RGBA } from '@repo/paint';
import type { ColorModifier } from '../../../src/tokens/types';
import { stripCollectionItemIds } from '../../_legacyCollectionRows';

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };

/**
 * Seed initial fills via the node object passed to `addNode`. Seeded fills are
 * turned into LEGACY rows (no `referenceId`) — the documents whose first
 * binding is also the moment an item is given the binding's key as its id.
 */
function addRect(graph: SceneGraph, extras: { fills?: Fill[] } = {}) {
  const node = createNode('rect', {
    transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
  });
  if (extras.fills) node.components.fills = { fills: extras.fills };
  graph.addNode(node);
  if (extras.fills) stripCollectionItemIds(graph, node.id, 'fills');
  return node.id;
}

describe('scalar ValueSource lifetimes', () => {
  it('ignores empty batches, writes an exact entry and drops the component with the last source', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const id = addRect(graph);
      writeValueSourceEntries(graph, id, []);
      expect(hasComponent(graph.getNode(id)!, 'valueSources')).toBe(false);

      writeValueSourceEntry(graph, id, {
        target: { kind: 'transform', field: 'width' },
        source: '{spacing.base}',
      });
      expect(hasComponent(graph.getNode(id)!, 'valueSources')).toBe(true);
      expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
        'transform:width': { source: '{spacing.base}' },
      });

      writeValueSourceEntry(graph, id, {
        target: { kind: 'transform', field: 'width' },
        source: '{w}',
      });
      clearValueSourceEntries(graph, id, []);
      expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
        'transform:width': { source: '{w}' },
      });

      clearValueSourceEntry(graph, id, 'transform:width');
      expect(hasComponent(graph.getNode(id)!, 'valueSources')).toBe(false);
    } finally {
      graph.destroy();
    }
  });

  it('writes multiple sources without clobbering and composes isolated and batched clears', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const id = addRect(graph);
      writeValueSourceEntries(graph, id, [
        { target: { kind: 'transform', field: 'width' }, source: '{w}' },
        { target: { kind: 'transform', field: 'height' }, source: '{h}' },
      ]);
      expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
        'transform:width': { source: '{w}' },
        'transform:height': { source: '{h}' },
      });

      clearValueSourceEntry(graph, id, 'transform:width');
      expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
        'transform:height': { source: '{h}' },
      });

      const nestedId = addRect(graph);
      writeValueSourceEntries(graph, nestedId, [
        { target: { kind: 'transform', field: 'width' }, source: '{w}' },
        { target: { kind: 'transform', field: 'height' }, source: '{h}' },
        { target: { kind: 'transform', field: 'x' }, source: '{x}' },
      ]);
      expect(graph.getNode(nestedId)!.components.valueSources?.sources).toEqual(
        {
          'transform:width': { source: '{w}' },
          'transform:height': { source: '{h}' },
          'transform:x': { source: '{x}' },
        },
      );
      graph.batchUpdate(() => {
        clearValueSourceEntry(graph, nestedId, 'transform:width');
        clearValueSourceEntry(graph, nestedId, 'transform:height');
      });
      expect(graph.getNode(nestedId)!.components.valueSources?.sources).toEqual(
        {
          'transform:x': { source: '{x}' },
        },
      );
    } finally {
      graph.destroy();
    }
  });

  it('round-trips subField and modifier when provided', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    const modifier: ColorModifier = {
      type: 'lighten',
      value: '0.2',
      space: 'srgb',
    };

    writeValueSourceEntry(graph, id, {
      target: { kind: 'fill', fillKey: 'f1', field: 'paint' },
      source: '{brand.primary}',
      modifier,
    });
    writeValueSourceEntry(graph, id, {
      target: { kind: 'text', field: 'fontSize' },
      source: '{typography.body}',
      subField: 'fontSize',
    });

    const node = graph.getNode(id)!;
    expect(node.components.valueSources!.sources['fill:f1:paint']).toEqual({
      source: '{brand.primary}',
      modifier,
    });
    expect(node.components.valueSources!.sources['text:fontSize']).toEqual({
      source: '{typography.body}',
      subField: 'fontSize',
    });
  });
});

it('stamps an actual legacy Fill and preserves its identity after the last source or a sibling source is cleared', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const addLegacyFill = () =>
      addRect(graph, {
        fills: [
          { paint: { type: 'solid', color: BLACK }, opacity: 1, visible: true },
        ],
      });
    const direct = addLegacyFill();
    expect(
      graph.getNode(direct)!.components.fills?.fills[0]?.referenceId,
    ).toBeUndefined();
    writeValueSourceEntry(graph, direct, {
      target: { kind: 'fill', fillKey: 'f1', field: 'paint' },
      source: '{brand.primary}',
    });
    expect(graph.getNode(direct)!.components.fills?.fills[0]?.referenceId).toBe(
      'f1',
    );
    expect(graph.getNode(direct)!.components.valueSources?.sources).toEqual({
      'fill:f1:paint': { source: '{brand.primary}' },
    });

    clearValueSourceEntry(graph, direct, 'fill:f1:paint');
    expect(graph.getNode(direct)!.components.fills?.fills[0]?.referenceId).toBe(
      'f1',
    );
    expect(hasComponent(graph.getNode(direct)!, 'valueSources')).toBe(false);

    const multi = addLegacyFill();
    expect(
      graph.getNode(multi)!.components.fills?.fills[0]?.referenceId,
    ).toBeUndefined();
    writeValueSourceEntries(graph, multi, [
      {
        target: { kind: 'fill', fillKey: 'f1', field: 'paint' },
        source: '{brand.primary}',
      },
      {
        target: { kind: 'fill', fillKey: 'f1', field: 'opacity' },
        source: '{brand.alpha}',
      },
    ]);
    expect(graph.getNode(multi)!.components.valueSources?.sources).toEqual({
      'fill:f1:paint': { source: '{brand.primary}' },
      'fill:f1:opacity': { source: '{brand.alpha}' },
    });
    clearValueSourceEntry(graph, multi, 'fill:f1:paint');
    expect(graph.getNode(multi)!.components.fills?.fills[0]?.referenceId).toBe(
      'f1',
    );
    expect(graph.getNode(multi)!.components.valueSources?.sources).toEqual({
      'fill:f1:opacity': { source: '{brand.alpha}' },
    });
  } finally {
    graph.destroy();
  }
});
