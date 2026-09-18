import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { createNode, type NodeType } from '../../src/nodes';
import { resolveStyleTargetIds } from '../../src/scene/hierarchy';

import {
  getStyleTargetPolicy,
  type StyleTargetProperty,
} from '../../src/scene/styleTargetPolicy';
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
  it.each([
    ['fill', 'compatible-descendants'],
    ['stroke', 'compatible-descendants'],
    ['cornerRadius', 'compatible-descendants'],
    ['perSideStroke', 'compatible-descendants'],
    ['effect', 'self'],
    ['opacity', 'self'],
    ['blend', 'self'],
    ['explicit', 'self'],
  ] satisfies readonly [StyleTargetProperty, string][])(
    '%s declares the compile-time-total group route %s',
    (property, groupRoute) => {
      expect(getStyleTargetPolicy(property).groupRoute).toBe(groupRoute);
    },
  );

  it('fill and stroke target only compatible descendants and stop at a frame', () => {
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
  });

  it('agrees with the component registry about which types carry fills and effects', () => {
    // These two lists used to be hand-maintained beside the registry and had drifted: `fill` had
    // lost `image` and `effect` had lost `section`, so the properties panel resolved an empty
    // target list and editing silently did nothing.
    const { graph, group, children } = groupWithChildren(['image']);
    const [image] = children;
    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).toEqual([
      image!.id,
    ]);

    const sectionGraph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    sectionGraph.addNode(section);
    expect(resolveStyleTargetIds(sectionGraph, [section.id], 'effect')).toEqual(
      [section.id],
    );
  });

  it('corner radius skips incompatible descendants while per-side stroke follows the rectangular contour', () => {
    const { graph, group, children } = groupWithChildren([
      'rect',
      'ellipse',
      'frame',
      'image',
    ]);
    const [rect, , frame, image] = children;

    expect(resolveStyleTargetIds(graph, [group.id], 'cornerRadius')).toEqual([
      rect!.id,
      frame!.id,
      image!.id,
    ]);
    // A per-side stroke needs sides to name, so it follows the rectangular
    // border contour rather than a node type: a rect and a frame have one, an
    // ellipse and an image do not. Components and instances are frame-typed,
    // so this one policy answers for them too.
    expect(resolveStyleTargetIds(graph, [group.id], 'perSideStroke')).toEqual([
      rect!.id,
      frame!.id,
    ]);
  });

  it.each(['effect', 'opacity', 'blend'] as const)(
    '%s targets the group compositing property itself',
    (property) => {
      const { graph, group } = groupWithChildren(['rect', 'ellipse']);
      expect(resolveStyleTargetIds(graph, [group.id], property)).toEqual([
        group.id,
      ]);
    },
  );

  it('explicit properties preserve direct selection semantics', () => {
    const { graph, group, children } = groupWithChildren(['rect']);
    expect(
      resolveStyleTargetIds(graph, [group.id, children[0]!.id], 'explicit'),
    ).toEqual([group.id, children[0]!.id]);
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

  it('visibility and locking do not change capability targeting', () => {
    const { graph, group, children } = groupWithChildren(['rect', 'ellipse']);
    graph.updateComponent(children[0]!.id, 'appearance', { locked: true });
    graph.updateComponent(children[1]!.id, 'appearance', { visible: false });

    expect(resolveStyleTargetIds(graph, [group.id], 'fill')).toEqual(
      children.map((node) => node.id),
    );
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
        fill,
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

  it('property: duplicate/overlapping selections cannot duplicate descendant targets', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom<NodeType>(
            'rect',
            'ellipse',
            'frame',
            'line',
            'image',
            'slice',
          ),
          {
            minLength: 1,
            maxLength: 12,
          },
        ),
        (types) => {
          const { graph, group } = groupWithChildren(types);
          const targets = resolveStyleTargetIds(graph, [group.id], 'fill');
          expect(new Set(targets).size).toBe(targets.length);
          expect(
            resolveStyleTargetIds(
              graph,
              [group.id, ...targets, group.id],
              'fill',
            ),
          ).toEqual(targets);
          expect(
            targets.every((id) => graph.getNode(id)?.type !== 'group'),
          ).toBe(true);
        },
      ),
      { numRuns: 150 },
    );
  });
});
