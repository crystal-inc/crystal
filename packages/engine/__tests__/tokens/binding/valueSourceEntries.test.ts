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
  const node = createNode('rect', { transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 } });
  if (extras.fills) node.components.fills = { fills: extras.fills };
  graph.addNode(node);
  if (extras.fills) stripCollectionItemIds(graph, node.id, 'fills');
  return node.id;
}

describe('writeValueSourceEntries', () => {
  it('writes a single { source } entry under bindingTargetKey', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);

    writeValueSourceEntry(graph, id, {
      target: { kind: 'transform', field: 'width' },
      source: '{spacing.base}',
    });

    const node = graph.getNode(id)!;
    expect(hasComponent(node, 'valueSources')).toBe(true);
    expect(node.components.valueSources!.sources['transform:width']).toEqual({
      source: '{spacing.base}',
    });
  });

  it('stamps referenceId onto a fill that has none, and stores the source entry', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, {
      fills: [{ paint: { type: 'solid', color: BLACK }, opacity: 1, visible: true }],
    });

    writeValueSourceEntry(graph, id, {
      target: { kind: 'fill', fillKey: 'f1', field: 'paint' },
      source: '{brand.primary}',
    });

    const node = graph.getNode(id)!;
    expect(node.components.fills?.fills[0]?.referenceId).toBe('f1');
    expect(node.components.valueSources!.sources['fill:f1:paint']).toEqual({
      source: '{brand.primary}',
    });
  });

  it('batches two writes in one call without clobbering', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);

    writeValueSourceEntries(graph, id, [
      { target: { kind: 'transform', field: 'width' }, source: '{w}' },
      { target: { kind: 'transform', field: 'height' }, source: '{h}' },
    ]);

    const node = graph.getNode(id)!;
    expect(node.components.valueSources!.sources['transform:width']).toEqual({ source: '{w}' });
    expect(node.components.valueSources!.sources['transform:height']).toEqual({ source: '{h}' });
  });

  it('round-trips subField and modifier when provided', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    const modifier: ColorModifier = { type: 'lighten', value: '0.2', space: 'srgb' };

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

  it('is a no-op for an empty writes array', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);

    writeValueSourceEntries(graph, id, []);

    expect(hasComponent(graph.getNode(id)!, 'valueSources')).toBe(false);
  });
});

describe('clearValueSourceEntries', () => {
  it('removes one entry while keeping the rest', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    writeValueSourceEntries(graph, id, [
      { target: { kind: 'transform', field: 'width' }, source: '{w}' },
      { target: { kind: 'transform', field: 'height' }, source: '{h}' },
    ]);

    clearValueSourceEntry(graph, id, 'transform:width');

    const node = graph.getNode(id)!;
    expect(node.components.valueSources!.sources['transform:width']).toBeUndefined();
    expect(node.components.valueSources!.sources['transform:height']).toEqual({ source: '{h}' });
  });

  it('composes sequential clears inside one outer transaction', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    writeValueSourceEntries(graph, id, [
      { target: { kind: 'transform', field: 'width' }, source: '{w}' },
      { target: { kind: 'transform', field: 'height' }, source: '{h}' },
      { target: { kind: 'transform', field: 'x' }, source: '{x}' },
    ]);

    graph.batchUpdate(() => {
      clearValueSourceEntry(graph, id, 'transform:width');
      clearValueSourceEntry(graph, id, 'transform:height');
    });

    expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
      'transform:x': { source: '{x}' },
    });
  });

  it('drops the valueSources component when the last entry is removed', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    writeValueSourceEntry(graph, id, {
      target: { kind: 'transform', field: 'width' },
      source: '{w}',
    });

    clearValueSourceEntry(graph, id, 'transform:width');

    expect(hasComponent(graph.getNode(id)!, 'valueSources')).toBe(false);
  });

  it('keeps a fill referenceId after its last entry is removed — the id is the item identity', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, {
      fills: [{ paint: { type: 'solid', color: BLACK }, opacity: 1, visible: true }],
    });
    writeValueSourceEntry(graph, id, {
      target: { kind: 'fill', fillKey: 'f1', field: 'paint' },
      source: '{brand.primary}',
    });
    expect(graph.getNode(id)!.components.fills?.fills[0]?.referenceId).toBe('f1');

    clearValueSourceEntry(graph, id, 'fill:f1:paint');

    expect(graph.getNode(id)!.components.fills?.fills[0]?.referenceId).toBe('f1');
  });

  it('keeps a fill referenceId still referenced by another remaining entry', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, {
      fills: [{ paint: { type: 'solid', color: BLACK }, opacity: 1, visible: true }],
    });
    writeValueSourceEntries(graph, id, [
      { target: { kind: 'fill', fillKey: 'f1', field: 'paint' }, source: '{brand.primary}' },
      { target: { kind: 'fill', fillKey: 'f1', field: 'opacity' }, source: '{brand.alpha}' },
    ]);

    clearValueSourceEntry(graph, id, 'fill:f1:paint');

    const node = graph.getNode(id)!;
    expect(node.components.fills?.fills[0]?.referenceId).toBe('f1');
    expect(node.components.valueSources!.sources['fill:f1:opacity']).toEqual({ source: '{brand.alpha}' });
  });

  it('is a no-op for an empty keys array', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph);
    writeValueSourceEntry(graph, id, {
      target: { kind: 'transform', field: 'width' },
      source: '{w}',
    });

    clearValueSourceEntries(graph, id, []);

    expect(graph.getNode(id)!.components.valueSources!.sources['transform:width']).toEqual({ source: '{w}' });
  });
});
