import { beforeEach, describe, expect, it } from 'vitest';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { createNode, type NodeType } from '../../src/nodes';
import { resolveStyleTargetIds } from '../../src/scene/hierarchy';

import { createStandaloneSceneGraph } from '../../src/testing';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

function groupWithChildren(types: readonly NodeType[]) {
  const graph = createStandaloneSceneGraph();
  const group = createNode('group', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  graph.addNode(group);
  const children = types.map((type) => {
    const child = createNode(type, {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(child, group.id);
    return child;
  });
  return { graph, group, children };
}

describe('style target policy', () => {
  it('routes paint through eligible descendants while retaining group and explicit targets', () => {
    const { graph, group, children } = groupWithChildren([
      'rect',
      'ellipse',
      'frame',
      'line',
      'slice',
    ]);
    const [rect, ellipse, frame, line] = children;
    const nestedRect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(nestedRect, frame!.id);

    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).toEqual([
      rect!.id,
      ellipse!.id,
      frame!.id,
    ]);
    expect(resolveStyleTargetIds(graph, [group.id], 'stroke')).toEqual([
      rect!.id,
      ellipse!.id,
      frame!.id,
      line!.id,
    ]);
    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).not.toContain(
      nestedRect.id,
    );

    // Image fills and Section effects drifted when they were kept in hand-written
    // per-property type lists instead of consulting the component registry.
    const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const image = createNode('image', { transform });
    const section = createNode('section', { transform });
    graph.addNode(image, group.id);
    graph.addNode(section);
    const fillTargets = [rect!.id, ellipse!.id, frame!.id, image.id];
    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).toEqual(
      fillTargets,
    );
    expect(resolveStyleTargetIds(graph, [section.id], 'effect')).toEqual([
      section.id,
    ]);
    expect(resolveStyleTargetIds(graph, [group.id], 'cornerRadius')).toEqual([
      rect!.id,
      frame!.id,
      image.id,
    ]);
    expect(resolveStyleTargetIds(graph, [group.id], 'perSideStroke')).toEqual([
      rect!.id,
      frame!.id,
    ]);

    // These properties belong to the group as a single compositing surface.
    for (const property of ['effect', 'opacity', 'blend'] as const) {
      expect(
        resolveStyleTargetIds(graph, [group.id], property),
        property,
      ).toEqual([group.id]);
    }
    expect(
      resolveStyleTargetIds(graph, [group.id, rect!.id], 'explicit'),
    ).toEqual([group.id, rect!.id]);

    graph.updateComponent(rect!.id, 'appearance', { locked: true });
    graph.updateComponent(ellipse!.id, 'appearance', { visible: false });
    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).toEqual(
      fillTargets,
    );
  });

  it('recurses through nested groups, deduplicates explicit overlap, and preserves order', () => {
    const graph = createStandaloneSceneGraph();
    const lead = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(lead);
    const outer = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    const inner = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(inner, outer.id);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect, inner.id);
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(ellipse, outer.id);

    expect(
      resolveStyleTargetIds(graph, [lead.id, outer.id, rect.id], 'fill'),
    ).toEqual([lead.id, rect.id, ellipse.id]);
  });

  it('skips incompatible direct nodes, missing ids, and empty groups', () => {
    const { graph, group, children } = groupWithChildren(['slice']);
    expect(
      resolveStyleTargetIds(
        graph,
        ['missing', group.id, children[0]!.id],
        'fill',
      ),
    ).toEqual([]);
    expect(resolveStyleTargetIds(graph, [], 'fill')).toEqual([]);
  });

  it('Figma oracle: descendant fill/radius survive ungroup and the group owns neither', () => {
    const { graph, group, children } = groupWithChildren(['rect', 'rect']);
    const fill = {
      paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    };
    for (const id of resolveStyleTargetIds(graph, [group.id], 'fill')) {
      graph.insertCollectionItem(id, 'fills', fill);
    }
    for (const id of resolveStyleTargetIds(graph, [group.id], 'cornerRadius')) {
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    }

    for (const child of children) graph.moveNode(child.id, null);
    graph.removeNode(group.id);

    for (const child of children) {
      expect(graph.getNode(child.id)?.components.fills?.fills).toContainEqual(
        expect.objectContaining(fill),
      );
      expect(
        graph.getNode(child.id)?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(12));
    }
  });

  it('a fresh group owns effects for subtree compositing but no paint box', () => {
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(group.components.effects).toEqual({ effects: [] });
    expect(group.components.fills).toBeUndefined();
    expect(group.components.strokes).toBeUndefined();
    expect(group.components.cornerRadius).toBeUndefined();
  });
});
