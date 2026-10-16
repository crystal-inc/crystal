import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { SYS_ID, SYS_PARENT_ID } from '../../src/scene/keys';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode, TransformComponent } from '../../src/nodes/types';
import { hasComponent } from '../../src/nodes/guards';
import { resolveEffectiveInstanceRoot } from '../../src/scene/resolvedInstanceTree';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { textFragmentToPmJson } from '../../src/nodes/text/textDocFragment';
import { LocalScene } from '../../src/scene/LocalScene';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import {
  prepareDuplicateForest,
  type DuplicateForestPlacement,
  type PreparedDuplicateForest,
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
import { componentLayerId } from '../../src/scene/componentIdentity';
import { componentFieldTarget } from '../../src/nodes/propertySchema/accessors';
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

describe('prepareDuplicateForest + materialize — clone content and geometry', () => {
  it('numbers effective instance labels without changing the source or an earlier duplicate preview', () => {
    const { graph, externalInstance } = componentFamilyWithInstance();
    graph.updateNode(externalInstance.id, { name: 'Instance A' });
    graph.updateComponent(externalInstance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Instance A' },
        },
        {
          layerPath: [],
          property: componentFieldTarget('appearance', ['opacity']),
          value: { kind: 'value', value: 0.4 },
        },
      ],
    });
    const source = graph.getNode(externalInstance.id)!;
    const sourceOverridesBefore = structuredClone(
      source.components.instanceOverrides,
    );
    const components = createTestComponentIndex(graph);
    const effective = (node: BaseNode) => {
      if (!hasComponent(node, 'instance'))
        throw new Error('Expected an instance');
      return resolveEffectiveInstanceRoot({
        pageId: 'page',
        components,
        rootInstance: node,
      }).node;
    };
    expect(effective(source).name).toBe('Instance A');

    const prepared = prepareOrThrow(graph, [source.id]);
    const { localScene, overlay } = overlayOver(graph);
    expect(prepared.project(overlay, NO_PLACEMENT).ok).toBe(true);
    const preview = localScene.getEffectiveNode(prepared.roots[0]!.resultId)!;
    expect(preview.name).toBe('Instance A 1');
    expect(effective(preview).name).toBe('Instance A 1');

    graph.addNode({ ...createNode('rect'), name: 'Instance A 1' });
    const result = prepared.materialize(graph, NO_PLACEMENT);
    if (!result.ok) throw new Error(result.error.kind);
    const copy = graph.getNode(result.rootIds[0]!)!;
    expect(copy.name).toBe('Instance A 2');
    expect(effective(copy).name).toBe('Instance A 2');
    expect(effective(copy).components.appearance.opacity).toBe(0.4);
    expect(effective(preview).name).toBe('Instance A 1');
    expect(graph.getNode(source.id)?.name).toBe('Instance A');
    expect(effective(graph.getNode(source.id)!).name).toBe('Instance A');
    expect(graph.getNode(source.id)?.components.instanceOverrides).toEqual(
      sourceOverridesBefore,
    );
  });

  it('reserves authored instance labels while preserving raw names and an earlier preview', () => {
    const { graph, externalInstance } = componentFamilyWithInstance();
    graph.updateNode(externalInstance.id, { name: 'Card 2' });
    graph.updateComponent(externalInstance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Hero 9' },
        },
      ],
    });
    const source = graph.getNode(externalInstance.id)!;
    const prepared = prepareOrThrow(graph, [source.id]);
    const { localScene, overlay } = overlayOver(graph);
    expect(prepared.project(overlay, NO_PLACEMENT).ok).toBe(true);
    const preview = localScene.getEffectiveNode(prepared.roots[0]!.resultId)!;
    expect(preview.name).toBe('Hero 10');

    graph.addNode({
      ...createNode('frame', {
        instance: source.components.instance,
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: { kind: 'node-field', field: 'name' },
              value: { kind: 'value', value: 'Hero 12' },
            },
          ],
        },
      }),
      name: 'Card 3',
    });
    const result = prepared.materialize(graph, NO_PLACEMENT);
    if (!result.ok) throw new Error(result.error.kind);
    const copy = graph.getNode(result.rootIds[0]!)!;
    if (!hasComponent(copy, 'instance'))
      throw new Error('Expected an instance');
    expect(copy.name).toBe('Hero 13');
    expect(
      resolveEffectiveInstanceRoot({
        pageId: 'page',
        components: createTestComponentIndex(graph),
        rootInstance: copy,
      }).node.name,
    ).toBe('Hero 13');
    expect(preview.name).toBe('Hero 10');
    expect(graph.getNode(source.id)!.name).toBe('Card 2');
    expect(graph.getNode(source.id)!.components.instanceOverrides).toEqual(
      source.components.instanceOverrides,
    );
  });

  it('numbers the effective label of an instance that still inherits its source name', () => {
    const { graph, externalInstance } = componentFamilyWithInstance();
    graph.updateNode(externalInstance.id, { name: 'Set' });
    const components = createTestComponentIndex(graph);
    const source = graph.getNode(externalInstance.id)!;
    if (!hasComponent(source, 'instance'))
      throw new Error('Expected an instance');
    expect(
      resolveEffectiveInstanceRoot({
        pageId: 'page',
        components,
        rootInstance: source,
      }).node.name,
    ).toBe('Set');
    expect(source.components.instanceOverrides).toBeUndefined();

    const [copyId] = materializeOrThrow(graph, [source.id]);
    const copy = graph.getNode(copyId!)!;
    if (!hasComponent(copy, 'instance'))
      throw new Error('Expected an instance');
    expect(
      resolveEffectiveInstanceRoot({
        pageId: 'page',
        components,
        rootInstance: copy,
      }).node.name,
    ).toBe('Set 1');
    expect(
      graph.getNode(source.id)?.components.instanceOverrides,
    ).toBeUndefined();
  });

  it('keeps projected duplicate names immutable when final names resolve a later collision', () => {
    const graph = createStandaloneSceneGraph();
    const frame = { ...createNode('frame'), name: 'Frame 1' };
    graph.addNode(frame);
    const prepared = prepareOrThrow(graph, [frame.id]);
    const { overlay } = overlayOver(graph);
    const projected: BaseNode[] = [];
    expect(
      prepared.project(overlay, new Map(), {
        mapNode: (node) => {
          projected.push(node);
          return node;
        },
      }).ok,
    ).toBe(true);
    graph.addNode({ ...createNode('frame'), name: 'Frame 2' });
    const result = prepared.materialize(graph, new Map());
    if (!result.ok) throw new Error(result.error.kind);
    expect(graph.getNode(result.rootIds[0]!)?.name).toBe('Frame 3');
    expect(projected[0]?.name).toBe('Frame 2');
  });

  it('rechecks name reservations after another node is created while a duplicate is prepared', () => {
    const graph = createStandaloneSceneGraph();
    const frame = { ...createNode('frame'), name: 'Frame 1' };
    graph.addNode(frame);
    const prepared = prepareOrThrow(graph, [frame.id]);
    graph.addNode({ ...createNode('frame'), name: 'Frame 2' });
    const result = prepared.materialize(graph, new Map());
    if (!result.ok) throw new Error(result.error.kind);
    expect(graph.getNode(result.rootIds[0]!)?.name).toBe('Frame 3');
  });

  it('numbers copies and descendants after the highest currently used name without renaming their sources', () => {
    const graph = createStandaloneSceneGraph();
    const frame = { ...createNode('frame'), name: 'Frame 1' };
    const child = { ...createNode('rect'), name: 'Rectangle 1' };
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    graph.addNode({ ...createNode('frame'), name: 'Frame 3' });
    const [copyId] = materializeOrThrow(graph, [frame.id]);
    expect(graph.getNode(copyId!)?.name).toBe('Frame 4');
    expect(graph.getChildren(copyId!)[0]?.name).toBe('Rectangle 2');
    expect(graph.getNode(frame.id)?.name).toBe('Frame 1');
    expect(graph.getNode(child.id)?.name).toBe('Rectangle 1');
  });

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

    // A projected ghost is a plain object; mutating it must not reach the source.
    const { overlay } = overlayOver(graph);
    let clone: BaseNode | undefined;
    const projected = prepareOrThrow(graph, [source.id]).project(
      overlay,
      NO_PLACEMENT,
      {
        mapNode: (node) => {
          clone ??= node;
          return node;
        },
      },
    );
    expect(projected.ok).toBe(true);
    if (!clone) throw new Error('expected a projected copy');
    clone.components.children!.flexLayout!.padding.left = 99;
    clone.components.children!.flexLayout!.distribution.gap = 77;
    const cloneStroke = clone.components.strokes!.strokes[0]!;
    if (cloneStroke.weight.kind !== 'per-side') {
      throw new Error('expected per-side stroke weight');
    }
    Reflect.set(cloneStroke.weight.values, 'left', 66);

    expect(
      graph.getNode(source.id)?.components.children?.flexLayout,
    ).toMatchObject({
      distribution: { gap: 12 },
      padding: { left: 4 },
    });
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

      const [duplicateId] = materializeOrThrow(graph, [source.id]);

      expect(graph.getNode(duplicateId!)?.components.transform).toMatchObject(
        expected,
      );
    },
  );

  it('duplicates a text node with an independent equivalent text document', () => {
    const graph = createStandaloneSceneGraph();
    const source = createRichTextNode();
    graph.addNode(source);

    const [duplicateId] = materializeOrThrow(graph, [source.id]);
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

    const [duplicateFrameId] = materializeOrThrow(graph, [frame.id]);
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

    const [newId] = materializeOrThrow(graph, [source.id]);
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

    const newIds = materializeOrThrow(graph, [a.id, b.id]);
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

    const [duplicateId] = materializeOrThrow(graph, [source.id]);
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

    const [newId] = materializeOrThrow(graph, [variant.id]);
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

      const [instanceId] = materializeOrThrow(graph, [variant.id]);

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

    const [newId] = materializeOrThrow(graph, [variant.id]);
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

    const [instanceId] = materializeOrThrow(graph, [variant.id]);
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

    const [newId] = materializeOrThrow(graph, [variant.id]);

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

    const [newId] = materializeOrThrow(graph, [variant.id]);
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

    const [newId] = materializeOrThrow(graph, [variant.id]);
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

    const [newId] = materializeOrThrow(graph, [variant.id]);
    expect(newId).toBeDefined();

    const newNode = graph.getNode(newId!)!;
    // Must be inside outerFrame (sibling of set), NOT inside the set
    expect(newNode.parentId).toBe(outerFrame.id);

    // The set's children should still be just the one variant
    expect(graph.getChildIds(set.id)).toHaveLength(1);
    expect(graph.getChildIds(set.id)[0]).toBe(variant.id);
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

    const [newRootId] = materializeOrThrow(graph, [root.id]);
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

// ─── the strict duplicate forest ─────────────────────────────────────────────

type StandaloneGraph = ReturnType<typeof createStandaloneSceneGraph>;

function addFrame(
  graph: StandaloneGraph,
  name: string,
  parentId: string | null = null,
) {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
  });
  node.name = name;
  graph.addNode(node, parentId);
  return graph.getNode(node.id)!;
}

function addRect(
  graph: StandaloneGraph,
  name: string,
  parentId: string | null = null,
) {
  const node = createNode('rect', {
    transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 },
  });
  node.name = name;
  graph.addNode(node, parentId);
  return graph.getNode(node.id)!;
}

/** A ComponentSet holding one variant, both under `parentId`. */
function addComponentSetWithVariant(
  graph: StandaloneGraph,
  parentId: string | null = null,
) {
  const set = addFrame(graph, 'Set', parentId);
  graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
  graph.updateComponent(set.id, 'children', {});
  const variant = addFrame(graph, 'Variant', set.id);
  graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
    variantAxes: [],
  });
  return { set: graph.getNode(set.id)!, variant: graph.getNode(variant.id)! };
}

/** A ComponentSet + variant, plus an instance of it living OUTSIDE the set. */
function componentFamilyWithInstance() {
  const graph = createStandaloneSceneGraph();
  const { set, variant } = addComponentSetWithVariant(graph);
  const externalInstance = addFrame(graph, 'Instance');
  graph.updateComponent(externalInstance.id, 'instance', {
    componentSetId: set.id,
    variantId: variant.id,
  });
  return {
    graph,
    set,
    variant,
    externalInstance: graph.getNode(externalInstance.id)!,
  };
}

const OUTER_SLOT_LAYER = componentLayerId('outer-slot');
const INNER_CAPTION_LAYER = componentLayerId('inner-caption');
const SWAP_DEF_ID = 'swap-def';

/**
 * An outer component family embedding an instance of an inner one, plus an
 * outer instance outside both — every typed component reference a duplicate
 * must follow (instance, overrides, swap def and values) appears exactly once.
 */
function nestedComponentFamilies() {
  const graph = createStandaloneSceneGraph();

  const innerSet = addFrame(graph, 'Inner set');
  graph.updateComponent(innerSet.id, 'children', {});
  graph.updateComponent(innerSet.id, 'componentSet', { defaultVariantId: '' });
  const innerVariant = addFrame(graph, 'Inner variant', innerSet.id);
  graph.updateComponent(innerVariant.id, 'componentVariant', {
    coordinates: {},
  });
  graph.updateComponent(innerSet.id, 'componentSet', {
    defaultVariantId: innerVariant.id,
    variantAxes: [],
  });
  const innerLayer = addRect(graph, 'Caption', innerVariant.id);
  graph.updateComponent(innerLayer.id, 'componentLayer', {
    id: INNER_CAPTION_LAYER,
  });

  const outerSet = addFrame(graph, 'Outer set');
  graph.updateComponent(outerSet.id, 'children', {});
  graph.updateComponent(outerSet.id, 'componentSet', { defaultVariantId: '' });
  graph.updateComponent(outerSet.id, 'componentPropertyDefs', {
    definitions: [
      {
        id: SWAP_DEF_ID,
        name: 'Slot',
        type: 'instanceSwap',
        defaultValue: innerSet.id,
        preferredValues: [innerSet.id],
      },
    ],
  });
  const outerVariant = addFrame(graph, 'Outer variant', outerSet.id);
  graph.updateComponent(outerVariant.id, 'componentVariant', {
    coordinates: {},
  });
  graph.updateComponent(outerSet.id, 'componentSet', {
    defaultVariantId: outerVariant.id,
    variantAxes: [],
  });
  const slot = addFrame(graph, 'Slot', outerVariant.id);
  graph.updateComponent(slot.id, 'componentLayer', { id: OUTER_SLOT_LAYER });
  graph.updateComponent(slot.id, 'instance', {
    componentSetId: innerSet.id,
    variantId: innerVariant.id,
  });
  graph.updateComponent(slot.id, 'componentPropertyRefs', {
    mainComponent: SWAP_DEF_ID,
  });
  graph.updateComponent(slot.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [INNER_CAPTION_LAYER],
        property: componentFieldTarget('appearance', ['opacity']),
        value: { kind: 'value', value: 0.5 },
      },
    ],
  });

  const outerInstance = addFrame(graph, 'Outer instance');
  graph.updateComponent(outerInstance.id, 'instance', {
    componentSetId: outerSet.id,
    variantId: outerVariant.id,
  });
  graph.updateComponent(outerInstance.id, 'componentProperties', {
    values: { [SWAP_DEF_ID]: innerSet.id },
  });
  graph.updateComponent(outerInstance.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [OUTER_SLOT_LAYER],
        property: componentFieldTarget('instance', ['componentSetId']),
        value: { kind: 'value', value: innerSet.id },
      },
    ],
  });

  return {
    graph,
    innerSet: graph.getNode(innerSet.id)!,
    innerVariant: graph.getNode(innerVariant.id)!,
    innerLayer: graph.getNode(innerLayer.id)!,
    outerSet: graph.getNode(outerSet.id)!,
    outerVariant: graph.getNode(outerVariant.id)!,
    slot: graph.getNode(slot.id)!,
    outerInstance: graph.getNode(outerInstance.id)!,
  };
}

const TEXT_DEF_ID = 'badge';

/**
 * A ComponentSet plus an instance whose TEXT property equals the set's node id
 * (ids like `"12"` are ordinary text). A swap property carries the same value,
 * so only the def's declared type separates reference from content.
 */
function componentSetWithSelfNamingTextProperty() {
  const graph = createStandaloneSceneGraph();
  const host = addFrame(graph, 'Host');

  const set = addFrame(graph, 'Set', host.id);
  graph.updateComponent(set.id, 'children', {});
  graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
  const variant = addFrame(graph, 'Variant', set.id);
  graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
    variantAxes: [],
  });
  graph.updateComponent(set.id, 'componentPropertyDefs', {
    definitions: [
      { id: TEXT_DEF_ID, name: 'Badge', type: 'text', defaultValue: 'Badge' },
      {
        id: SWAP_DEF_ID,
        name: 'Slot',
        type: 'instanceSwap',
        defaultValue: set.id,
        preferredValues: [set.id],
      },
    ],
  });

  const instance = addFrame(graph, 'Instance', host.id);
  graph.updateComponent(instance.id, 'instance', {
    componentSetId: set.id,
    variantId: variant.id,
  });
  graph.updateComponent(instance.id, 'componentProperties', {
    values: { [TEXT_DEF_ID]: set.id, [SWAP_DEF_ID]: set.id },
  });
  graph.updateComponent(instance.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [],
        property: componentFieldTarget('componentProperties', [
          'values',
          TEXT_DEF_ID,
        ]),
        value: { kind: 'value', value: set.id },
      },
      {
        layerPath: [],
        property: componentFieldTarget('componentProperties', [
          'values',
          SWAP_DEF_ID,
        ]),
        value: { kind: 'value', value: set.id },
      },
    ],
  });

  return {
    graph,
    host,
    set: graph.getNode(set.id)!,
    instance: graph.getNode(instance.id)!,
  };
}

const SHARED_LAYER = componentLayerId('shared-layer');

/**
 * Two unrelated families whose layers share one persisted logical id, plus an
 * instance of the second overriding it: layer ids are unique only per family.
 */
function familiesSharingALayerId() {
  const graph = createStandaloneSceneGraph();

  function family(name: string) {
    const set = addFrame(graph, `${name} set`);
    graph.updateComponent(set.id, 'children', {});
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    const variant = addFrame(graph, `${name} variant`, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
      variantAxes: [],
    });
    const layer = addRect(graph, `${name} layer`, variant.id);
    graph.updateComponent(layer.id, 'componentLayer', { id: SHARED_LAYER });
    return { set: graph.getNode(set.id)!, variant: graph.getNode(variant.id)! };
  }

  const first = family('First');
  const second = family('Second');
  const instance = addFrame(graph, 'Instance of second');
  graph.updateComponent(instance.id, 'instance', {
    componentSetId: second.set.id,
    variantId: second.variant.id,
  });
  graph.updateComponent(instance.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [SHARED_LAYER],
        property: componentFieldTarget('appearance', ['opacity']),
        value: { kind: 'value', value: 0.25 },
      },
    ],
  });
  return { graph, first, second, instance: graph.getNode(instance.id)! };
}

const DEEP_SLOT_LAYER = componentLayerId('deep-slot');
const DEEP_CAPTION_LAYER = componentLayerId('deep-caption');

/**
 * An override on [Slot, Caption], two segments deep — the only shape reaching
 * the unscoped-union fallback for segment 1. `decoy` adds a third family reusing
 * `DEEP_CAPTION_LAYER`, making that id ambiguous across the copied families.
 */
function familiesWithDeepOverridePath({ decoy }: { decoy: boolean }) {
  const graph = createStandaloneSceneGraph();

  function emptySet(name: string) {
    const set = addFrame(graph, `${name} set`);
    graph.updateComponent(set.id, 'children', {});
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    const variant = addFrame(graph, `${name} variant`, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
      variantAxes: [],
    });
    return { setId: set.id, variantId: variant.id };
  }

  const inner = emptySet('Inner');
  const caption = addRect(graph, 'Caption', inner.variantId);
  graph.updateComponent(caption.id, 'componentLayer', {
    id: DEEP_CAPTION_LAYER,
  });

  const outer = emptySet('Outer');
  const slot = addFrame(graph, 'Slot', outer.variantId);
  graph.updateComponent(slot.id, 'componentLayer', { id: DEEP_SLOT_LAYER });
  graph.updateComponent(slot.id, 'instance', {
    componentSetId: inner.setId,
    variantId: inner.variantId,
  });

  const decoySet = decoy ? emptySet('Decoy') : null;
  if (decoySet) {
    const decoyLayer = addRect(graph, 'Decoy caption', decoySet.variantId);
    graph.updateComponent(decoyLayer.id, 'componentLayer', {
      id: DEEP_CAPTION_LAYER,
    });
  }

  const outerInstance = addFrame(graph, 'Outer instance');
  graph.updateComponent(outerInstance.id, 'instance', {
    componentSetId: outer.setId,
    variantId: outer.variantId,
  });
  graph.updateComponent(outerInstance.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [DEEP_SLOT_LAYER, DEEP_CAPTION_LAYER],
        property: componentFieldTarget('appearance', ['opacity']),
        value: { kind: 'value', value: 0.5 },
      },
    ],
  });

  return {
    graph,
    innerSetId: inner.setId,
    outerSetId: outer.setId,
    decoySetId: decoySet?.setId ?? null,
    outerInstanceId: outerInstance.id,
  };
}

/** The single child of `parentId`, as a node. */
function onlyChild(graph: StandaloneGraph, parentId: string) {
  const childIds = graph.getChildIds(parentId);
  expect(childIds).toHaveLength(1);
  return graph.getNode(childIds[0]!)!;
}

function prepareOrThrow(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): PreparedDuplicateForest {
  const result = prepareDuplicateForest(graph, sourceIds);
  if (!result.ok) throw new Error(`prepare failed: ${result.error.kind}`);
  return result.prepared;
}

/**
 * Prepare and materialize `sourceIds` in one step, throwing on either failure.
 * The failure paths are covered by the forest describes below.
 */
function materializeOrThrow(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): readonly string[] {
  const prepared = prepareOrThrow(graph, sourceIds);
  const result = prepared.materialize(graph, new Map());
  if (!result.ok) throw new Error(`materialize failed: ${result.error.kind}`);
  return result.rootIds;
}

/** The single addressed layer override, separate from the copy's root name. */
function onlyLayerOverride(node: BaseNode) {
  const overrides =
    node.components.instanceOverrides?.properties.filter(
      (override) => override.layerPath.length > 0,
    ) ?? [];
  expect(overrides).toHaveLength(1);
  return overrides[0]!;
}

function overlayOver(graph: StandaloneGraph) {
  const localScene = new LocalScene(graph);
  return { localScene, overlay: localScene.forOwner(Symbol('forest-test')) };
}

const NO_PLACEMENT: DuplicateForestPlacement = new Map();

describe('prepareDuplicateForest', () => {
  it('normalizes an ancestor and descendant to one result root', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    const child = addRect(graph, 'child', frame.id);

    const result = prepareDuplicateForest(graph, [frame.id, child.id]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.roots.map((root) => root.sourceId)).toEqual([
      frame.id,
    ]);

    // The descendant is carried inside the frame's copy, not written as a
    // second root of its own.
    const materialized = result.prepared.materialize(graph, new Map());
    expect(materialized.ok).toBe(true);
    if (!materialized.ok) return;
    const [frameCopyId] = materialized.rootIds;
    expect(graph.getRootIds()).toEqual([frame.id, frameCopyId]);
    const copiedChildIds = graph.getChildIds(frameCopyId!);
    expect(copiedChildIds).toHaveLength(1);
    expect(copiedChildIds[0]).not.toBe(child.id);
  });

  it('returns one failure and prepares no nodes when any requested source is missing', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');

    expect(prepareDuplicateForest(graph, [rect.id, 'missing'])).toEqual({
      ok: false,
      error: { kind: 'missing-source', sourceId: 'missing' },
    });
    expect(graph.getRootIds()).toEqual([rect.id]);
  });

  it('keeps result roots in first-request order and collapses repeated ids', () => {
    const graph = createStandaloneSceneGraph();
    const first = addRect(graph, 'first');
    const second = addRect(graph, 'second');

    const prepared = prepareOrThrow(graph, [
      second.id,
      first.id,
      second.id,
      first.id,
    ]);

    expect(prepared.roots.map((root) => root.sourceId)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it('keeps the scalar ancestor read sequence for a replaced graph reader', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const outer = addFrame(graph, 'outer');
      const inner = addFrame(graph, 'inner', outer.id);
      const a = addRect(graph, 'a', inner.id);
      const b = addRect(graph, 'b', inner.id);
      const read = graph.getNode.bind(graph);
      const queries: string[] = [];
      graph.getNode = (id) => {
        queries.push(id);
        return read(id);
      };
      const result = prepareDuplicateForest(graph, [b.id, a.id]);
      expect(result.ok).toBe(true);
      expect(queries.slice(0, 6)).toEqual([
        b.id,
        a.id,
        inner.id,
        outer.id,
        inner.id,
        outer.id,
      ]);
    } finally {
      graph.destroy();
    }
  });

  it.each([SYS_PARENT_ID, SYS_ID])(
    'retains legacy preparation for malformed native %s headers',
    (key) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const graph = new SceneGraph(doc, nodes, {});
      try {
        const parent = addFrame(graph, 'parent');
        const a = addRect(graph, 'a', parent.id);
        const b = addRect(graph, 'b', parent.id);
        nodes.get(a.id)!.set(key, key === SYS_ID ? 'missing-header' : '');
        const result = prepareDuplicateForest(graph, [b.id, a.id]);
        if (key === SYS_ID) {
          expect(result).toEqual({
            ok: false,
            error: { kind: 'missing-source', sourceId: 'missing-header' },
          });
        } else {
          expect(result.ok).toBe(true);
          if (result.ok)
            expect(result.prepared.roots.map((root) => root.sourceId)).toEqual([
              b.id,
              a.id,
            ]);
        }
        expect(graph.getAllNodes().size).toBe(3);
      } finally {
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it.each([Array.prototype, Object.prototype])(
    'does not serialize node IDs when filtering native duplicate roots (%#)',
    (prototype) => {
      const graph = createStandaloneSceneGraph();
      const parent = addFrame(graph, 'parent');
      const a = addRect(graph, 'a', parent.id);
      const b = addRect(graph, 'b', parent.id);
      const original = Object.getOwnPropertyDescriptor(prototype, 'toJSON');
      try {
        let result: ReturnType<typeof prepareDuplicateForest>;
        try {
          Object.defineProperty(prototype, 'toJSON', {
            configurable: true,
            value: () => {
              throw new Error('unexpected JSON conversion');
            },
          });
          result = prepareDuplicateForest(graph, [b.id, a.id]);
        } finally {
          if (original) Object.defineProperty(prototype, 'toJSON', original);
          else Reflect.deleteProperty(prototype, 'toJSON');
        }
        expect(result.ok).toBe(true);
        if (result.ok)
          expect(result.prepared.roots.map((root) => root.sourceId)).toEqual([
            b.id,
            a.id,
          ]);
      } finally {
        graph.destroy();
      }
    },
  );

  it('prepares native siblings without rereading the shared ancestry for every requested root', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
    const ids: string[] = [];
    graph.batchUpdate(() => {
      let parentId: string | null = null;
      for (let depth = 0; depth < 32; depth++) {
        const parent = createNode('frame');
        graph.addNode(parent, parentId);
        parentId = parent.id;
      }
      for (let child = 0; child < 200; child++) {
        const node = createNode('rect');
        graph.addNode(node, parentId);
        ids.push(node.id);
      }
    });
    const transaction = Object.getOwnPropertyDescriptor(doc, '_transaction')!;
    let reads = 0;
    Object.defineProperty(doc, '_transaction', {
      configurable: true,
      get: () => {
        reads++;
        return transaction.value;
      },
    });
    try {
      const requested = [...ids].reverse();
      const result = prepareDuplicateForest(graph, [
        ...requested,
        ...requested,
      ]);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.prepared.roots.map((root) => root.sourceId)).toEqual(
        requested,
      );
      expect(graph.getAllNodes().size).toBe(232);
      expect(reads).toBeLessThan(ids.length * 12);
    } finally {
      Object.defineProperty(doc, '_transaction', transaction);
      graph.destroy();
      doc.destroy();
    }
  });

  it('reports every id it will write, parents before children, in materialize order', () => {
    const graph = createStandaloneSceneGraph();
    const first = addFrame(graph, 'first');
    addRect(graph, 'first child', first.id);
    const second = addFrame(graph, 'second');
    addRect(graph, 'second child', second.id);

    const before = new Set(graph.getAllNodes().keys());
    const prepared = prepareOrThrow(graph, [second.id, first.id]);
    const nodeIds = prepared.nodeIds;

    const materialized = prepared.materialize(graph, new Map());
    expect(materialized.ok).toBe(true);
    if (!materialized.ok) return;

    // Exactly the ids that were written, no more and no fewer.
    const written = [...graph.getAllNodes().keys()].filter(
      (id) => !before.has(id),
    );
    expect([...nodeIds].sort()).toEqual([...written].sort());
    // Roots in request order, each immediately followed by its own subtree.
    expect(nodeIds).toEqual([
      materialized.rootIds[0],
      graph.getChildIds(materialized.rootIds[0]!)[0],
      materialized.rootIds[1],
      graph.getChildIds(materialized.rootIds[1]!)[0],
    ]);
    // A parent is always named before any of its children.
    for (const [index, id] of nodeIds.entries()) {
      const parentId = graph.getNode(id)!.parentId;
      if (parentId === null) continue;
      expect(nodeIds.indexOf(parentId)).toBeLessThan(index);
    }
  });

  it('keeps the written-id list stable across a placement and a later removal', () => {
    const graph = createStandaloneSceneGraph();
    const host = addFrame(graph, 'host');
    const frame = addFrame(graph, 'frame');
    addRect(graph, 'child', frame.id);

    const prepared = prepareOrThrow(graph, [frame.id]);
    const before = prepared.nodeIds;
    const rootId = prepared.roots[0]!.resultId;

    const materialized = prepared.materialize(
      graph,
      new Map([[rootId, { parentId: host.id }]]),
    );
    expect(materialized.ok).toBe(true);
    graph.removeNode(rootId);

    // The list says what the forest WROTE, not what is still there.
    expect(prepared.nodeIds).toEqual(before);
    expect(graph.getNode(rootId)).toBeUndefined();
  });

  it('normalizes a descendant away regardless of where it sits in the request', () => {
    const graph = createStandaloneSceneGraph();
    const outer = addFrame(graph, 'outer');
    const inner = addFrame(graph, 'inner', outer.id);
    const leaf = addRect(graph, 'leaf', inner.id);
    const sibling = addRect(graph, 'sibling');

    const prepared = prepareOrThrow(graph, [
      leaf.id,
      sibling.id,
      inner.id,
      outer.id,
    ]);

    expect(prepared.roots.map((root) => root.sourceId)).toEqual([
      sibling.id,
      outer.id,
    ]);
  });

  it('rejects an empty request as an invalid root set', () => {
    const graph = createStandaloneSceneGraph();

    expect(prepareDuplicateForest(graph, [])).toEqual({
      ok: false,
      error: { kind: 'invalid-root-set', sourceIds: [] },
    });
  });

  it('does not mutate the graph while preparing', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    addRect(graph, 'child', frame.id);
    const { variant } = addComponentSetWithVariant(graph);
    const nodesBefore = graph.getAllNodes().size;
    const versionBefore = graph.getVersion();

    prepareOrThrow(graph, [frame.id, variant.id]);

    expect(graph.getAllNodes().size).toBe(nodesBefore);
    expect(graph.getVersion()).toBe(versionBefore);
  });

  it('classifies an unreconstructable variant placement as singular-placement', () => {
    // No legal document reaches this; the proxy fakes a degenerate ancestor so
    // the defensive branch's classification stays pinned.
    const graph = createStandaloneSceneGraph();
    const outer = addFrame(graph, 'outer');
    const { variant } = addComponentSetWithVariant(graph, outer.id);
    const degenerate = new Proxy(graph, {
      get(target, property, receiver) {
        if (property === 'getNode') {
          return (id: string) => {
            const node = target.getNode(id);
            if (!node || id !== outer.id) return node;
            return {
              ...node,
              components: {
                ...node.components,
                transform: {
                  ...node.components.transform,
                  rotation: Number.NaN,
                },
              },
            };
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as unknown as SceneGraphLike;

    expect(prepareDuplicateForest(degenerate, [variant.id])).toEqual({
      ok: false,
      error: { kind: 'singular-placement', sourceId: variant.id },
    });
  });
});

describe('PreparedDuplicateForest.project', () => {
  it('projects the whole forest as ghosts and leaves the document untouched', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    addRect(graph, 'child', frame.id);
    const nodesBefore = graph.getAllNodes().size;
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [frame.id]);
    const result = prepared.project(overlay, NO_PLACEMENT);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [rootId] = result.rootIds;
    expect(rootId).toBe(prepared.roots[0]!.resultId);
    expect(localScene.getEffectiveNode(rootId!)).toBeDefined();
    expect(localScene.getEffectiveParent(rootId!)).toBeNull();
    expect(
      localScene.getEffectiveChildEntries(rootId!).map((entry) => entry.id),
    ).toHaveLength(1);
    expect(graph.getNode(rootId!)).toBeUndefined();
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('applies the node mapper to every projected ghost', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    addRect(graph, 'child', frame.id);
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [frame.id]);
    prepared.project(overlay, NO_PLACEMENT, {
      mapNode: (node) => ({
        ...node,
        components: {
          ...node.components,
          appearance: { ...node.components.appearance, opacity: 0.5 },
        },
      }),
    });

    const rootId = prepared.roots[0]!.resultId;
    const childId = localScene.getEffectiveChildEntries(rootId)[0]!.id;
    expect(
      localScene.getEffectiveNode(rootId)?.components.appearance.opacity,
    ).toBe(0.5);
    expect(
      localScene.getEffectiveNode(childId)?.components.appearance.opacity,
    ).toBe(0.5);
  });

  it('chains sibling indices from the base the caller supplies', () => {
    const graph = createStandaloneSceneGraph();
    const first = addRect(graph, 'first');
    const second = addRect(graph, 'second');
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [first.id, second.id]);
    prepared.project(overlay, NO_PLACEMENT, {
      lastSiblingIndex: (parentId) =>
        localScene.getEffectiveChildEntries(parentId).at(-1)?.index ?? null,
    });

    expect(
      localScene.getEffectiveChildEntries(null).map((entry) => entry.id),
    ).toEqual([
      first.id,
      second.id,
      prepared.roots[0]!.resultId,
      prepared.roots[1]!.resultId,
    ]);
  });

  it('honours a placement parent and root transform', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const frame = addFrame(graph, 'frame');
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [rect.id]);
    const resultId = prepared.roots[0]!.resultId;
    prepared.project(
      overlay,
      new Map([[resultId, { parentId: frame.id, transform: { x: 7, y: 9 } }]]),
    );

    expect(localScene.getEffectiveParent(resultId)).toBe(frame.id);
    expect(
      localScene.getEffectiveNode(resultId)?.components.transform,
    ).toMatchObject({ x: 7, y: 9 });
  });

  it('projects while another owner holds a reparent claim on a source', () => {
    // A Move drag over frame B claims the rect, then Option is held. The claim
    // is only a preview, so staleness must be judged on the canonical graph.
    const graph = createStandaloneSceneGraph();
    const frameA = addFrame(graph, 'A');
    const frameB = addFrame(graph, 'B');
    const rect = addRect(graph, 'rect', frameA.id);
    const { localScene, overlay } = overlayOver(graph);
    const dragStructure = localScene.forOwner(Symbol('drag-structure'));
    dragStructure.reparent(rect.id, frameB.id);

    const prepared = prepareOrThrow(graph, [rect.id]);
    const result = prepared.project(overlay, NO_PLACEMENT);

    expect(result.ok).toBe(true);
    const resultId = prepared.roots[0]!.resultId;
    expect(localScene.getEffectiveNode(resultId)).toBeDefined();
    expect(localScene.getEffectiveParent(resultId)).toBe(frameA.id);
  });

  it('projects a root the caller placed itself even after its source moved', () => {
    // With a placement, only the source's existence is checked, not its parent.
    const graph = createStandaloneSceneGraph();
    const home = addFrame(graph, 'home');
    const elsewhere = addFrame(graph, 'elsewhere');
    const rect = addRect(graph, 'rect', home.id);
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [rect.id]);
    graph.moveNode(rect.id, elsewhere.id);
    const resultId = prepared.roots[0]!.resultId;

    const result = prepared.project(
      overlay,
      new Map([[resultId, { parentId: elsewhere.id }]]),
    );

    expect(result.ok).toBe(true);
    expect(localScene.getEffectiveParent(resultId)).toBe(elsewhere.id);
  });

  it('projects a placed variant root whose ComponentSet moved', () => {
    // The SET's parent is only the default landing spot, so a placement
    // replaces it; the variant is still inside that set.
    const graph = createStandaloneSceneGraph();
    const host = addFrame(graph, 'host');
    const { set, variant } = addComponentSetWithVariant(graph);
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [variant.id]);
    const resultId = prepared.roots[0]!.resultId;
    graph.moveNode(set.id, host.id);

    const result = prepared.project(
      overlay,
      new Map([[resultId, { parentId: host.id }]]),
    );

    expect(result.ok).toBe(true);
    expect(localScene.getEffectiveParent(resultId)).toBe(host.id);
  });

  it('projects nothing when a source was removed after preparation', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const { localScene, overlay } = overlayOver(graph);

    const prepared = prepareOrThrow(graph, [rect.id]);
    graph.removeNode(rect.id);

    expect(prepared.project(overlay, NO_PLACEMENT)).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: rect.id },
    });
    expect(localScene.isEmpty()).toBe(true);
  });
});

describe('PreparedDuplicateForest.materialize', () => {
  it('adds the prepared forest under the source parents by default', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    const child = addRect(graph, 'child', frame.id);

    const prepared = prepareOrThrow(graph, [child.id]);
    const result = prepared.materialize(graph, NO_PLACEMENT);

    expect(result).toEqual({
      ok: true,
      rootIds: [prepared.roots[0]!.resultId],
    });
    expect(graph.getNode(prepared.roots[0]!.resultId)?.parentId).toBe(frame.id);
  });

  it('is one-shot: a second write is refused rather than duplicating the ids', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'frame');
    addRect(graph, 'child', frame.id);

    const prepared = prepareOrThrow(graph, [frame.id]);
    expect(prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);
    const afterFirst = graph.getAllNodes().size;

    // A `Result`, not a throw out of `SceneGraph.addNode`'s duplicate-id guard.
    expect(prepared.materialize(graph, NO_PLACEMENT)).toEqual({
      ok: false,
      error: { kind: 'already-materialized' },
    });
    expect(graph.getAllNodes().size).toBe(afterFirst);
  });

  it('stays writable after a REFUSED write, which wrote nothing', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');

    const prepared = prepareOrThrow(graph, [rect.id]);
    // Refused: the placement names an id that is not one of this forest's roots.
    expect(
      prepared.materialize(graph, new Map([['not-a-root', { parentId: null }]]))
        .ok,
    ).toBe(false);
    // The forest is unconsumed — only a successful write spends it.
    expect(prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);
  });

  it('honours a placement parent, index and root transform', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const frame = addFrame(graph, 'frame');
    const existing = addRect(graph, 'existing', frame.id);

    const prepared = prepareOrThrow(graph, [rect.id]);
    const resultId = prepared.roots[0]!.resultId;
    const result = prepared.materialize(
      graph,
      new Map([
        [resultId, { parentId: frame.id, index: 0, transform: { x: 7, y: 9 } }],
      ]),
    );

    expect(result.ok).toBe(true);
    expect(graph.getNode(resultId)?.components.transform).toMatchObject({
      x: 7,
      y: 9,
    });
    expect(graph.getChildIds(frame.id)).toEqual([resultId, existing.id]);
  });

  it('writes nothing when a source moved after preparation', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const frame = addFrame(graph, 'frame');

    const prepared = prepareOrThrow(graph, [rect.id]);
    graph.moveNode(rect.id, frame.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(prepared.materialize(graph, NO_PLACEMENT)).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: rect.id },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('writes nothing when the ComponentSet behind a variant duplicate moved', () => {
    // The instance lands beside the SET, so the set's parent link is measured.
    const graph = createStandaloneSceneGraph();
    const host = addFrame(graph, 'host');
    const { set, variant } = addComponentSetWithVariant(graph);

    const prepared = prepareOrThrow(graph, [variant.id]);
    graph.moveNode(set.id, host.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(prepared.materialize(graph, NO_PLACEMENT)).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: set.id },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('still refuses a placed variant root whose variant joined another ComponentSet', () => {
    // A placement cannot excuse the variant's own parent link: the prepared
    // instance already names that set, which the variant may have left.
    const graph = createStandaloneSceneGraph();
    const host = addFrame(graph, 'host');
    const first = addComponentSetWithVariant(graph);
    const second = addComponentSetWithVariant(graph);

    const prepared = prepareOrThrow(graph, [first.variant.id]);
    const resultId = prepared.roots[0]!.resultId;
    graph.moveNode(first.variant.id, second.set.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(
      prepared.materialize(graph, new Map([[resultId, { parentId: host.id }]])),
    ).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: first.variant.id },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('still refuses a placed root whose source was deleted', () => {
    // Placing a root relaxes the parent-link half of its fingerprint, never the
    // existence half.
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const frame = addFrame(graph, 'frame');

    const prepared = prepareOrThrow(graph, [rect.id]);
    const resultId = prepared.roots[0]!.resultId;
    graph.removeNode(rect.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(
      prepared.materialize(
        graph,
        new Map([[resultId, { parentId: frame.id }]]),
      ),
    ).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: rect.id },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('rejects a placement keyed by something that is not a result root', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');

    const prepared = prepareOrThrow(graph, [rect.id]);
    const nodesBefore = graph.getAllNodes().size;

    expect(
      prepared.materialize(graph, new Map([[rect.id, { parentId: null }]])),
    ).toEqual({
      ok: false,
      error: { kind: 'invalid-root-set', sourceIds: [rect.id] },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('writes nothing when a placement names a parent that no longer resolves', () => {
    const graph = createStandaloneSceneGraph();
    const rect = addRect(graph, 'rect');
    const frame = addFrame(graph, 'frame');

    const prepared = prepareOrThrow(graph, [rect.id]);
    const resultId = prepared.roots[0]!.resultId;
    graph.removeNode(frame.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(
      prepared.materialize(
        graph,
        new Map([[resultId, { parentId: frame.id }]]),
      ),
    ).toEqual({
      ok: false,
      error: { kind: 'stale-source', sourceId: rect.id },
    });
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });

  it('materializes a direct variant as an instance of its set', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = addComponentSetWithVariant(graph);

    const prepared = prepareOrThrow(graph, [variant.id]);
    const result = prepared.materialize(graph, NO_PLACEMENT);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      graph.getNode(result.rootIds[0]!)?.components.instance,
    ).toMatchObject({ componentSetId: set.id, variantId: variant.id });
  });

  it('materializes every root or none when one root is a stale variant', () => {
    const graph = createStandaloneSceneGraph();
    const host = addFrame(graph, 'host');
    const rect = addRect(graph, 'rect');
    const { set, variant } = addComponentSetWithVariant(graph);

    const prepared = prepareOrThrow(graph, [rect.id, variant.id]);
    graph.moveNode(set.id, host.id);
    const nodesBefore = graph.getAllNodes().size;

    expect(prepared.materialize(graph, NO_PLACEMENT).ok).toBe(false);
    expect(graph.getAllNodes().size).toBe(nodesBefore);
  });
});

// ─── typed component-reference remapping ─────────────────────────────────────

describe('duplicate forest component references', () => {
  it('never rewrites a component definition reference to a variant-as-instance result', () => {
    const { graph, set, variant, externalInstance } =
      componentFamilyWithInstance();

    const result = prepareDuplicateForest(graph, [
      variant.id,
      externalInstance.id,
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const [variantRoot, copiedInstanceRoot] = result.prepared.roots;
    const copiedInstance = graph.getNode(copiedInstanceRoot!.resultId)!;
    // The variant root's RESULT is an instance, not a component definition —
    // nothing may ever point at it as if it were one.
    expect(copiedInstance.components.instance).toMatchObject({
      componentSetId: set.id,
      variantId: variant.id,
    });
    expect(copiedInstance.components.instance?.variantId).not.toBe(
      variantRoot!.resultId,
    );
    expect(copiedInstance.components.instance?.componentSetId).not.toBe(
      variantRoot!.resultId,
    );
  });

  it('rewrites a sibling instance to a ComponentSet copied in the same forest', () => {
    const { graph, externalInstance, set } = componentFamilyWithInstance();

    const result = prepareDuplicateForest(graph, [set.id, externalInstance.id]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const [copiedSet, copiedInstance] = result.prepared.roots;
    const copiedVariantId = onlyChild(graph, copiedSet!.resultId).id;
    expect(
      graph.getNode(copiedInstance!.resultId)?.components.instance,
    ).toMatchObject({
      componentSetId: copiedSet!.resultId,
      variantId: copiedVariantId,
    });
  });

  it('leaves an instance of a ComponentSet outside the forest pointing at the original', () => {
    const { graph, set, variant, externalInstance } =
      componentFamilyWithInstance();

    const result = prepareDuplicateForest(graph, [externalInstance.id]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    expect(
      graph.getNode(result.prepared.roots[0]!.resultId)?.components.instance,
    ).toMatchObject({ componentSetId: set.id, variantId: variant.id });
  });

  it('follows every typed reference when two component families are copied together', () => {
    const { graph, innerSet, outerSet, outerInstance } =
      nestedComponentFamilies();

    const result = prepareDuplicateForest(graph, [
      outerSet.id,
      innerSet.id,
      outerInstance.id,
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const [outerSetRoot, innerSetRoot, outerInstanceRoot] =
      result.prepared.roots;

    const copiedInnerSet = graph.getNode(innerSetRoot!.resultId)!;
    const copiedInnerVariant = onlyChild(graph, copiedInnerSet.id);
    const copiedInnerLayer = onlyChild(graph, copiedInnerVariant.id);
    const copiedInnerLayerPath = [
      copiedInnerLayer.components.componentLayer!.id,
    ];

    const copiedOuterSet = graph.getNode(outerSetRoot!.resultId)!;
    const copiedOuterVariant = onlyChild(graph, copiedOuterSet.id);
    const copiedSlot = onlyChild(graph, copiedOuterVariant.id);

    // The nested instance follows the copied inner family, not the source.
    expect(copiedSlot.components.instance?.componentSetId).toBe(
      copiedInnerSet.id,
    );
    expect(copiedSlot.components.instance?.variantId).toBe(
      copiedInnerVariant.id,
    );

    // Its overrides address the copied inner family's LOGICAL layer ids.
    expect(copiedInnerLayerPath).not.toEqual([INNER_CAPTION_LAYER]);
    expect(onlyLayerOverride(copiedSlot).layerPath).toEqual(
      copiedInnerLayerPath,
    );

    // ComponentSet defaults and the instance-swap definition follow the copies.
    expect(copiedOuterSet.components.componentSet?.defaultVariantId).toBe(
      copiedOuterVariant.id,
    );
    expect(copiedInnerSet.components.componentSet?.defaultVariantId).toBe(
      copiedInnerVariant.id,
    );
    expect(
      copiedOuterSet.components.componentPropertyDefs?.definitions[0],
    ).toMatchObject({
      id: SWAP_DEF_ID,
      defaultValue: copiedInnerSet.id,
      preferredValues: [copiedInnerSet.id],
    });

    // Def ids are scoped to their own set and travel with the copy unchanged.
    expect(copiedSlot.components.componentPropertyRefs).toEqual({
      mainComponent: SWAP_DEF_ID,
    });

    const copiedOuterInstance = graph.getNode(outerInstanceRoot!.resultId)!;
    expect(copiedOuterInstance.components.instance?.componentSetId).toBe(
      copiedOuterSet.id,
    );
    expect(
      copiedOuterInstance.components.componentProperties?.values[SWAP_DEF_ID],
    ).toBe(copiedInnerSet.id);

    const copiedOverride = onlyLayerOverride(copiedOuterInstance);
    expect(copiedOverride.layerPath).toEqual([
      copiedSlot.components.componentLayer!.id,
    ]);
    expect(copiedOverride.value).toEqual({
      kind: 'value',
      value: copiedInnerSet.id,
    });
  });

  it('leaves the source override tree untouched and unshared', () => {
    const { graph, innerSet, outerSet, outerInstance } =
      nestedComponentFamilies();
    const sourceOverride = graph.getNode(outerInstance.id)!.components
      .instanceOverrides!.properties[0]!;
    const sourceOverrideBefore = JSON.parse(JSON.stringify(sourceOverride));

    const result = prepareDuplicateForest(graph, [
      outerSet.id,
      innerSet.id,
      outerInstance.id,
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedOverride = onlyLayerOverride(
      graph.getNode(result.prepared.roots[2]!.resultId)!,
    );

    expect(
      graph.getNode(outerInstance.id)!.components.instanceOverrides!
        .properties[0],
    ).toEqual(sourceOverrideBefore);
    expect(copiedOverride).not.toBe(sourceOverride);
    expect(copiedOverride.layerPath).not.toBe(sourceOverride.layerPath);
  });

  it('resolves a logical layer id shared by two copied families through the addressed family', () => {
    const { graph, first, second, instance } = familiesSharingALayerId();

    const result = prepareDuplicateForest(graph, [
      first.set.id,
      second.set.id,
      instance.id,
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedSecondSet = graph.getNode(result.prepared.roots[1]!.resultId)!;
    const copiedSecondLayer = onlyChild(
      graph,
      onlyChild(graph, copiedSecondSet.id).id,
    );
    const copiedInstance = graph.getNode(result.prepared.roots[2]!.resultId)!;

    // Resolved through the instance's OWN family, so the other family's copy of
    // the same persisted id cannot capture it.
    expect(onlyLayerOverride(copiedInstance).layerPath).toEqual([
      copiedSecondLayer.components.componentLayer!.id,
    ]);
  });

  it('leaves an override path alone when only an unrelated family sharing the id is copied', () => {
    const { graph, first, second, instance } = familiesSharingALayerId();

    // The instance's own family (`second`) is NOT copied, so its override keeps
    // the original id; the copy of `first` has no claim on this path.
    const result = prepareDuplicateForest(graph, [first.set.id, instance.id]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedInstance = graph.getNode(result.prepared.roots[1]!.resultId)!;
    expect(copiedInstance.components.instance?.componentSetId).toBe(
      second.set.id,
    );
    expect(onlyLayerOverride(copiedInstance).layerPath).toEqual([SHARED_LAYER]);
  });

  it('rewrites a DEEP override segment onto the copy of the family that claims it', () => {
    const { graph, innerSetId, outerSetId, outerInstanceId } =
      familiesWithDeepOverridePath({ decoy: false });

    const result = prepareDuplicateForest(graph, [
      innerSetId,
      outerSetId,
      outerInstanceId,
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedCaption = onlyChild(
      graph,
      onlyChild(graph, graph.getNode(result.prepared.roots[0]!.resultId)!.id)
        .id,
    );
    const copiedSlot = onlyChild(
      graph,
      onlyChild(graph, graph.getNode(result.prepared.roots[1]!.resultId)!.id)
        .id,
    );
    const copiedInstance = graph.getNode(result.prepared.roots[2]!.resultId)!;

    // Segment 0 through the instance's own family; segment 1 — the one the
    // unscoped union answers — through the copied inner family.
    expect(onlyLayerOverride(copiedInstance).layerPath).toEqual([
      copiedSlot.components.componentLayer!.id,
      copiedCaption.components.componentLayer!.id,
    ]);
    // Both really moved, so neither assertion above is satisfied by inaction.
    expect(copiedSlot.components.componentLayer!.id).not.toBe(DEEP_SLOT_LAYER);
    expect(copiedCaption.components.componentLayer!.id).not.toBe(
      DEEP_CAPTION_LAYER,
    );
  });

  it('leaves a DEEP override segment alone when two copied families claim its id', () => {
    const { graph, innerSetId, outerSetId, decoySetId, outerInstanceId } =
      familiesWithDeepOverridePath({ decoy: true });

    // Inner and Decoy both regenerate DEEP_CAPTION_LAYER, to different ids.
    const result = prepareDuplicateForest(graph, [
      innerSetId,
      decoySetId!,
      outerSetId,
      outerInstanceId,
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedSlot = onlyChild(
      graph,
      onlyChild(graph, graph.getNode(result.prepared.roots[2]!.resultId)!.id)
        .id,
    );
    const copiedInstance = graph.getNode(result.prepared.roots[3]!.resultId)!;

    // Segment 0 is still exact — its family is named by the instance itself.
    // Segment 1 is left EXACTLY as it was rather than guessed between families.
    expect(onlyLayerOverride(copiedInstance).layerPath).toEqual([
      copiedSlot.components.componentLayer!.id,
      DEEP_CAPTION_LAYER,
    ]);
  });

  it('rewrites an instance-swap value but never a text value equal to the same copied ComponentSet id', () => {
    const { graph, host, set, instance } =
      componentSetWithSelfNamingTextProperty();
    const originalSetId = set.id;

    const result = prepareDuplicateForest(graph, [host.id]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, NO_PLACEMENT).ok).toBe(true);

    const copiedHostId = result.prepared.roots[0]!.resultId;
    const [copiedSetId, copiedInstanceId] = graph.getChildIds(copiedHostId);
    const copiedSet = graph.getNode(copiedSetId!)!;
    const copiedInstance = graph.getNode(copiedInstanceId!)!;
    expect(copiedSet.components.componentSet).toBeDefined();
    expect(copiedSet.id).not.toBe(originalSetId);

    const values = copiedInstance.components.componentProperties!.values;
    // Only the def's declared type separates these two same-string entries.
    expect(values[SWAP_DEF_ID]).toBe(copiedSet.id);
    expect(values[TEXT_DEF_ID]).toBe(originalSetId);

    // The same rule applies to the override payload.
    const overrides = copiedInstance.components.instanceOverrides!.properties;
    const overrideFor = (defId: string) =>
      overrides.find(
        (override) =>
          override.property.kind === 'component-field' &&
          override.property.component === 'componentProperties' &&
          override.property.path[1] === defId,
      )!;
    expect(overrideFor(SWAP_DEF_ID).value).toEqual({
      kind: 'value',
      value: copiedSet.id,
    });
    expect(overrideFor(TEXT_DEF_ID).value).toEqual({
      kind: 'value',
      value: originalSetId,
    });

    // The source instance is untouched by either decision.
    expect(
      graph.getNode(instance.id)!.components.componentProperties!.values,
    ).toEqual({ [TEXT_DEF_ID]: originalSetId, [SWAP_DEF_ID]: originalSetId });
  });
});
