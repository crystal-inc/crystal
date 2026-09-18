import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { textFragmentToPmJson } from '../../src/nodes/text/textDocFragment';
import {
  duplicateNodes,
  prepareDuplicateNodes,
} from '../../src/operations/duplicateNodes';
import {
  canonicalLinearSegment,
  concatAffine,
  getWorldTransform,
  IDENTITY_AFFINE,
  localPositionUnderParent,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  type Point,
} from '../../src/geometry';
import type { TransformComponent } from '../../src/nodes/types';
import {
  expectSamePoints,
  PIXEL_SNAP_TOLERANCE,
  worldCorners,
} from './_worldPlacement';

const RICH_TEXT_DOC_JSON = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: {
        textAlign: 'center',
        paragraphSpacing: 8,
        paragraphIndent: 12,
      },
      content: [
        {
          type: 'text',
          marks: [
            {
              type: 'fontWeight',
              attrs: { value: 700, tokenRef: null },
            },
          ],
          text: 'Clone me intact',
        },
      ],
    },
  ],
} as const;

function createRichTextNode() {
  const node = createNode('text', {
    transform: { x: 10, y: 20, width: 120, height: 40, rotation: 0 },
  });
  node.components.text!.doc = buildTextDocFragment([
    {
      attrs: {
        textAlign: 'center',
        paragraphSpacing: 8,
        paragraphIndent: 12,
      },
      runs: [
        {
          text: 'Clone me intact',
          marks: [
            {
              type: 'fontWeight',
              attrs: { value: 700, tokenRef: null },
            },
          ],
        },
      ],
    },
  ]);
  return node;
}

function localCorners(
  transform: Pick<TransformComponent, 'width' | 'height'>,
): Point[] {
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ];
}

function maxCornerDistance(
  first: readonly Point[],
  second: readonly Point[],
): number {
  expect(first).toHaveLength(second.length);
  return Math.max(
    ...first.map((point, index) =>
      Math.hypot(point.x - second[index]!.x, point.y - second[index]!.y),
    ),
  );
}

describe('duplicateNodes', () => {
  it('prepares an independent current Flex and local-stroke snapshot', () => {
    const graph = createStandaloneSceneGraph();
    const source = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'center' },
          distribution: { mode: 'packed', gap: 12 },
          wrap: true,
          counterAxis: { mode: 'auto', gap: 9 },
          stacking: 'first-on-top',
          padding: { top: 1, right: 2, bottom: 3, left: 4 },
          strokesIncludedInLayout: true,
        },
      },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'solid',
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            opacity: 1,
            visible: true,
            position: 'inside',
            weight: {
              kind: 'per-side',
              values: { top: 1, right: 2, bottom: 3, left: 4 },
            },
          },
        ],
      },
    });
    graph.addNode(source);

    const prepared = prepareDuplicateNodes(graph, [source.id]);
    const clone = prepared.nodes[0]!;
    clone.components.children!.flexLayout!.padding.left = 99;
    clone.components.children!.flexLayout!.distribution.gap = 77;
    const cloneStroke = clone.components.strokes!.strokes[0]!;
    if (cloneStroke.weight.kind !== 'per-side') {
      throw new Error('expected per-side stroke weight');
    }
    Reflect.set(cloneStroke.weight.values, 'left', 66);

    expect(graph.getNode(source.id)?.components.children?.flexLayout).toMatchObject(
      {
        distribution: { gap: 12 },
        padding: { left: 4 },
      },
    );
    expect(
      graph.getNode(source.id)?.components.strokes?.strokes[0]?.weight,
    ).toEqual({
      kind: 'per-side',
      values: { top: 1, right: 2, bottom: 3, left: 4 },
    });
  });

  it.each([
    ['rotation', 41, { rotation: 41, skew: -13 }],
    ['skew', 22, { rotation: 17, skew: 22 }],
  ] as const)(
    'preserves both transform basis fields after a partial %s update',
    (field, value, expected) => {
      const graph = createStandaloneSceneGraph();
      const source = createNode('rect', {
        transform: {
          x: 1,
          y: 2,
          width: 30,
          height: 40,
          rotation: 17,
          skew: -13,
        },
      });
      graph.addNode(source);
      graph.updateComponent(source.id, 'transform', { [field]: value });

      const [duplicateId] = duplicateNodes(graph, [source.id]);

      expect(graph.getNode(duplicateId!)?.components.transform).toMatchObject(
        expected,
      );
    },
  );

  it('duplicates a text node with an independent equivalent text document', () => {
    const graph = createStandaloneSceneGraph();
    const source = createRichTextNode();
    graph.addNode(source);

    const [duplicateId] = duplicateNodes(graph, [source.id]);
    const original = graph.getNode(source.id)!;
    const duplicate = graph.getNode(duplicateId!)!;

    expect(duplicate.components.text!.doc).not.toBe(
      original.components.text!.doc,
    );
    expect(textFragmentToPmJson(original.components.text!.doc)).toEqual(
      RICH_TEXT_DOC_JSON,
    );
    expect(textFragmentToPmJson(duplicate.components.text!.doc)).toEqual(
      RICH_TEXT_DOC_JSON,
    );
  });

  it('duplicates a frame with a text descendant and preserves its document', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 10, y: 20, width: 240, height: 160, rotation: 0 },
    });
    graph.addNode(frame);
    const text = createRichTextNode();
    graph.addNode(text, frame.id);

    const [duplicateFrameId] = duplicateNodes(graph, [frame.id]);
    const [duplicateTextId] = graph.getChildIds(duplicateFrameId!);
    const original = graph.getNode(text.id)!;
    const duplicate = graph.getNode(duplicateTextId!)!;

    expect(duplicate.components.text!.doc).not.toBe(
      original.components.text!.doc,
    );
    expect(textFragmentToPmJson(original.components.text!.doc)).toEqual(
      RICH_TEXT_DOC_JSON,
    );
    expect(textFragmentToPmJson(duplicate.components.text!.doc)).toEqual(
      RICH_TEXT_DOC_JSON,
    );
  });

  it('duplicates a single root node — new id, same parent, preserves children', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 50, y: 100, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(parent);
    const source = createNode('rect', {
      transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(source, parent.id);
    const child = createNode('rect', {
      transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(child, source.id);

    const [newId] = duplicateNodes(graph, [source.id]);
    expect(newId).toBeDefined();
    expect(newId).not.toBe(source.id);

    const newNode = graph.getNode(newId!)!;
    expect(newNode.parentId).toBe(parent.id);

    // Should have one child (cloned child under new root)
    const newChildren = graph.getChildIds(newId!);
    expect(newChildren).toHaveLength(1);
    expect(newChildren[0]).not.toBe(child.id);
  });

  it('duplicates multiple nodes — returns array in input order', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 25, y: 50, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 175, y: 50, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(a);
    graph.addNode(b);

    const newIds = duplicateNodes(graph, [a.id, b.id]);
    expect(newIds).toHaveLength(2);
    expect(newIds[0]).not.toBe(a.id);
    expect(newIds[1]).not.toBe(b.id);
    expect(newIds[0]).not.toBe(newIds[1]);
  });

  it('preserves canonical line geometry when duplicating', () => {
    const graph = createStandaloneSceneGraph();
    const geometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 94.6, y: 63.45 },
    );
    const source = createNode('line', {
      transform: geometry.transform,
      points: { points: geometry.points },
    });
    graph.addNode(source);

    const [duplicateId] = duplicateNodes(graph, [source.id]);
    const duplicate = graph.getNode(duplicateId!)!;

    expect(duplicate.components.transform).toEqual(geometry.transform);
    expect(duplicate.components.points).toEqual({ points: geometry.points });
  });

  it('variant of ComponentSet duplicates as an instance (frame with instance component)', () => {
    const graph = createStandaloneSceneGraph();

    // ComponentSet at non-zero position to catch transform-space bugs
    const set = createNode('frame', {
      transform: { x: 100, y: 50, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const [newId] = duplicateNodes(graph, [variant.id]);
    expect(newId).toBeDefined();

    const newNode = graph.getNode(newId!)!;
    expect(newNode.components.instance).toBeDefined();
    expect(newNode.components.instance?.componentSetId).toBe(set.id);
    expect(newNode.components.instance?.variantId).toBe(variant.id);
    expect(newNode.components.fills).toBeUndefined();
    expect(newNode.components.strokes).toBeUndefined();
    expect(newNode.components.effects).toBeUndefined();
  });

  it.each([
    ['rotation', 31, { rotation: 31, skew: -13 }],
    ['skew', -21, { rotation: 17, skew: -21 }],
  ] as const)(
    'variant instance preserves its transform basis and world corners after a partial %s update under a neutral ComponentSet',
    (field, value, expected) => {
      const graph = createStandaloneSceneGraph();
      const set = createNode('frame', {
        transform: { x: 100, y: 50, width: 200, height: 100, rotation: 0 },
      });
      graph.addNode(set);
      graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
      graph.updateComponent(set.id, 'children', {});

      const variant = createNode('frame', {
        transform: {
          x: 10,
          y: 20,
          width: 100,
          height: 80,
          rotation: 17,
          skew: -13,
        },
      });
      graph.addNode(variant, set.id);
      graph.updateComponent(variant.id, 'componentVariant', {
        coordinates: {},
      });
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
      });
      graph.updateComponent(variant.id, 'transform', { [field]: value });
      const before = worldCorners(graph, variant.id);

      const [instanceId] = duplicateNodes(graph, [variant.id]);

      expectSamePoints(
        worldCorners(graph, instanceId!),
        before,
        PIXEL_SNAP_TOLERANCE,
      );
      expect(graph.getNode(instanceId!)?.components.transform).toMatchObject(
        expected,
      );
    },
  );

  it('variant instance preserves the source pose under a rotated ancestor', () => {
    // The instance is parented one level UP from the variant, so its stored
    // position is measured along the target parent's axes. Differencing the two
    // world positions measures along WORLD axes instead — correct only while the
    // chain is unrotated.
    const graph = createStandaloneSceneGraph();

    const rotated = createNode('frame', {
      transform: { x: 10, y: 20, width: 600, height: 600, rotation: 40 },
    });
    graph.addNode(rotated);

    const set = createNode('frame', {
      transform: { x: 50, y: 60, width: 200, height: 100, rotation: 15 },
    });
    graph.addNode(set, rotated.id);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 25 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const before = worldCorners(graph, variant.id);

    const [newId] = duplicateNodes(graph, [variant.id]);
    expect(graph.getNode(newId!)!.parentId).toBe(rotated.id);

    // Same four corners on screen: position AND orientation carried across,
    // to within the whole-unit snap the graph applies to the stored position.
    expectSamePoints(worldCorners(graph, newId!), before, PIXEL_SNAP_TOLERANCE);
  });

  it('duplicates a reflected, skewed Component Set variant with its full affine placement', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: {
        x: 40,
        y: 70,
        width: 1_000,
        height: 800,
        rotation: 31,
        skew: -17,
      },
    });
    graph.addNode(outer);

    const set = createNode('frame', {
      transform: {
        x: 200,
        y: 140,
        width: 300,
        height: 220,
        rotation: 37,
        skew: 23,
        flipHorizontal: true,
      },
    });
    graph.addNode(set, outer.id);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: {
        // Centre the variant in the set so the full-affine placement lands on
        // whole-pixel model values and can be compared without snap tolerance.
        x: 100,
        y: 70,
        width: 100,
        height: 80,
        rotation: 0,
      },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const sourceCorners = worldCorners(graph, variant.id);
    const targetParentId = outer.id;
    const oldLocal = localPositionUnderParent(
      graph,
      variant.id,
      targetParentId,
    );
    const oldManualTransform: TransformComponent = {
      x: oldLocal.x,
      y: oldLocal.y,
      width: variant.components.transform.width,
      height: variant.components.transform.height,
      rotation:
        variant.components.transform.rotation +
        set.components.transform.rotation,
      skew: variant.components.transform.skew ?? 0,
    };
    const oldManualWorld = concatAffine(
      targetParentId ? nodeWorldAffine(graph, targetParentId) : IDENTITY_AFFINE,
      transformAffine(oldManualTransform),
    );
    const oldManualCorners = localCorners(oldManualTransform).map((point) =>
      mapAffinePoint(oldManualWorld, point),
    );

    const [instanceId] = duplicateNodes(graph, [variant.id]);
    const instanceCorners = worldCorners(graph, instanceId!);
    const oldManualPlacementDistance = maxCornerDistance(
      sourceCorners,
      oldManualCorners,
    );

    expect(maxCornerDistance(sourceCorners, instanceCorners)).toBeLessThan(
      1e-8,
    );
    expect(oldManualPlacementDistance).toBeGreaterThan(60);
  });

  it('gives the instance a local rotation that is not wrapped away from the source', () => {
    // The local rotation must not be built by subtracting two independently
    // wrapped world angles: a variant at -30 under an unrotated set would come
    // back as 330 and show in the properties panel as a rotation nobody applied.
    const graph = createStandaloneSceneGraph();
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: -30 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const [newId] = duplicateNodes(graph, [variant.id]);

    expect(graph.getNode(newId!)!.components.transform.rotation).toBe(-30);
  });

  it('variant instance preserves the source variant world position', () => {
    // Regression for transform-space bug: copying variant.local verbatim to the
    // instance dropped the ComponentSet's transform contribution, placing the
    // instance at a different world position than the source.
    const graph = createStandaloneSceneGraph();

    // ComponentSet sits at world (100, 50) under root
    const set = createNode('frame', {
      transform: { x: 100, y: 50, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    // Variant at local (10, 20) → world (110, 70)
    const variant = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const variantWorld = getWorldTransform(graph, variant.id);
    expect(variantWorld).toMatchObject({ x: 110, y: 70 });

    const [newId] = duplicateNodes(graph, [variant.id]);
    const newWorld = getWorldTransform(graph, newId!);

    // Instance must land at the SAME world position as the source variant
    expect(newWorld.x).toBe(variantWorld.x);
    expect(newWorld.y).toBe(variantWorld.y);
  });

  it('variant instance preserves world position through nested ancestors', () => {
    // Same invariant under a deeper ancestor chain: outerFrame > set > variant.
    const graph = createStandaloneSceneGraph();

    const outerFrame = createNode('frame', {
      transform: { x: 30, y: 40, width: 800, height: 600, rotation: 0 },
    });
    graph.addNode(outerFrame);

    const set = createNode('frame', {
      transform: { x: 50, y: 60, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(set, outerFrame.id);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    // variant world = outer(30,40) + set(50,60) + variant(10,20) = (90, 120)
    const variantWorld = getWorldTransform(graph, variant.id);
    expect(variantWorld).toMatchObject({ x: 90, y: 120 });

    const [newId] = duplicateNodes(graph, [variant.id]);
    const newNode = graph.getNode(newId!)!;
    const newWorld = getWorldTransform(graph, newId!);

    // Instance is sibling of set (parented under outerFrame), and its world
    // position matches the source variant.
    expect(newNode.parentId).toBe(outerFrame.id);
    expect(newWorld.x).toBe(variantWorld.x);
    expect(newWorld.y).toBe(variantWorld.y);
  });

  it('variant instance lands as sibling of the ComponentSet, not inside it', () => {
    const graph = createStandaloneSceneGraph();

    const outerFrame = createNode('frame', {
      transform: { x: 80, y: 120, width: 800, height: 600, rotation: 0 },
    });
    graph.addNode(outerFrame);

    const set = createNode('frame', {
      transform: { x: 40, y: 20, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(set, outerFrame.id);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', {
      transform: { x: 5, y: 15, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const [newId] = duplicateNodes(graph, [variant.id]);
    expect(newId).toBeDefined();

    const newNode = graph.getNode(newId!)!;
    // Must be inside outerFrame (sibling of set), NOT inside the set
    expect(newNode.parentId).toBe(outerFrame.id);

    // The set's children should still be just the one variant
    expect(graph.getChildIds(set.id)).toHaveLength(1);
    expect(graph.getChildIds(set.id)[0]).toBe(variant.id);
  });

  it('returns slots index-aligned with input: null for missing sources, new id for successful clones', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 200, y: 75, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(rect);

    const result = duplicateNodes(graph, [
      'does-not-exist',
      rect.id,
      'also-missing',
    ]);
    expect(result).toHaveLength(3);
    expect(result[0]).toBeNull();
    expect(result[1]).not.toBeNull();
    expect(result[1]).not.toBe(rect.id);
    expect(result[2]).toBeNull();
  });

  it('deep-clone preserves child→parent relationships under new ids', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 25, y: 35, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(root);
    const child1 = createNode('rect', {
      transform: { x: 5, y: 5, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(child1, root.id);
    const child2 = createNode('rect', {
      transform: { x: 30, y: 5, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(child2, root.id);

    const [newRootId] = duplicateNodes(graph, [root.id]);
    expect(newRootId).toBeDefined();

    const newRootChildren = graph.getChildIds(newRootId!);
    expect(newRootChildren).toHaveLength(2);
    // Each cloned child should point at the new root, not the original
    for (const childId of newRootChildren) {
      const c = graph.getNode(childId)!;
      expect(c.parentId).toBe(newRootId);
      expect(childId).not.toBe(child1.id);
      expect(childId).not.toBe(child2.id);
    }
  });
});
