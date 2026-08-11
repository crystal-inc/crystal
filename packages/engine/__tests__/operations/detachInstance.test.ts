import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT_CONFIG, hasAutoLayout } from '@repo/engine/layout';
import {
  createInstanceNode,
  buildTextDocFragment,
  hasComponent,
  readPlainText,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { detachInstanceInPlace } from '@repo/engine/operations';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';

describe('detachInstanceInPlace', () => {
  it('turns an instance into a plain frame without changing what it displays', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0.2, b: 0.27, a: 1 });
    const set = createTestNode('frame', {
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'placeholder' },
    });
    graph.addNode(set);

    const variant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: false },
      fills: { fills: [inheritedFill] },
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    });
    graph.addNode(instance);

    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(detached.components.children?.clipContent).toBe(false);
    expect(detached.components.fills?.fills).toEqual([inheritedFill]);
    expect(detached.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );
    const detachedChildren = graph.getChildren(instance.id);
    expect(detachedChildren).toHaveLength(1);
    expect(detachedChildren[0]!.id).not.toBe(child.id);
    expect(detachedChildren[0]!.type).toBe('rect');
  });

  it('preserves the complete auto-layout configuration on the detached frame', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'placeholder' },
    });
    graph.addNode(set);

    const layout = {
      ...DEFAULT_LAYOUT_CONFIG,
      mode: 'vertical' as const,
      primaryAxisAlign: 'space-between' as const,
      crossAxisAlign: 'max' as const,
      paddingTop: 8,
      paddingRight: 12,
      paddingBottom: 16,
      paddingLeft: 20,
      gap: 24,
      itemReverseZIndex: true,
      widthSizing: 'hug' as const,
      heightSizing: 'fixed' as const,
      wrap: true,
    };
    const variant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: true, layout },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    });
    graph.addNode(instance);

    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(hasAutoLayout(detached)).toBe(true);
    expect(detached.components.children).toEqual({
      clipContent: true,
      layout,
    });
  });

  it('clears instance auto-layout when the source variant has none', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'placeholder' },
    });
    graph.addNode(set);

    const variant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: false },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    });
    graph.addNode(instance);
    graph.updateComponent(instance.id, 'children', {
      layout: DEFAULT_LAYOUT_CONFIG,
    });

    expect(hasAutoLayout(graph.getNode(instance.id)!)).toBe(true);
    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasAutoLayout(detached)).toBe(false);
    expect(detached.components.children).toEqual({
      clipContent: false,
      layout: null,
    });
  });

  it('reports a non-instance without mutating it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    graph.addNode(frame);

    expect(detachInstanceInPlace(graph, frame.id)).toMatchObject({
      code: 'not-instance',
    });
    expect(graph.getNode(frame.id)).toEqual(frame);
  });

  it('materializes boolean, text, and instance-swap values into the detached subtree', () => {
    const graph = createStandaloneSceneGraph();

    const addTargetSet = (name: string) => {
      const set = {
        ...createTestNode('frame', {
          component: { isComponent: true },
          componentSet: { defaultVariantId: 'placeholder' },
        }),
        name,
      };
      graph.addNode(set);
      const variant = createTestNode('frame', {
        component: { isComponent: true },
        children: { clipContent: false },
      });
      graph.addNode(variant, set.id);
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
      });
      return { set, variant };
    };

    const originalTarget = addTargetSet('Original icon');
    const swappedTarget = addTargetSet('Swapped icon');
    const mainSet = {
      ...createTestNode('frame', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'placeholder' },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'visible-def',
              name: 'Show icon',
              type: 'boolean' as const,
              defaultValue: true,
            },
            {
              id: 'text-def',
              name: 'Label',
              type: 'text' as const,
              defaultValue: 'Default label',
            },
            {
              id: 'swap-def',
              name: 'Icon',
              type: 'instanceSwap' as const,
              defaultValue: originalTarget.set.id,
            },
          ],
        },
      }),
      name: 'Button',
    };
    graph.addNode(mainSet);
    const mainVariant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: false },
    });
    graph.addNode(mainVariant, mainSet.id);
    graph.updateComponent(mainSet.id, 'componentSet', {
      defaultVariantId: mainVariant.id,
    });

    const icon = {
      ...createTestNode('rect', {
        componentPropertyRefs: { visible: 'visible-def' },
      }),
      name: 'Icon',
    };
    graph.addNode(icon, mainVariant.id);
    const label = {
      ...createTestNode('text', {
        componentPropertyRefs: { characters: 'text-def' },
      }),
      name: 'Label',
    };
    label.components.text!.doc = buildTextDocFragment([
      {
        attrs: { textAlign: 'center' },
        runs: [
          {
            text: 'Source label',
            marks: [
              {
                type: 'fontSize',
                attrs: { value: 24, variableRef: null },
              },
            ],
          },
        ],
      },
    ]);
    graph.addNode(label, mainVariant.id);
    const nested = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 24, height: 24, rotation: 0 },
        mainComponentId: originalTarget.set.id,
        activeVariantId: originalTarget.variant.id,
      }),
      name: 'Nested icon',
    };
    nested.components.componentPropertyRefs = { mainComponent: 'swap-def' };
    graph.addNode(nested, mainVariant.id);

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: mainSet.id,
      activeVariantId: mainVariant.id,
    });
    instance.components.componentProperties = {
      values: {
        'visible-def': false,
        'text-def': 'Detached label',
        'swap-def': swappedTarget.set.id,
      },
    };
    graph.addNode(instance);

    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(detached.components.instance).toBeUndefined();
    expect(detached.components.componentProperties).toBeUndefined();
    const detachedChildren = graph.getDescendants(instance.id);
    const detachedIcon = detachedChildren.find(({ name }) => name === 'Icon')!;
    const detachedLabel = detachedChildren.find(
      ({ name }) => name === 'Label',
    )!;
    const detachedNested = detachedChildren.find(
      ({ name }) => name === 'Nested icon',
    )!;
    expect(detachedIcon.components.appearance.visible).toBe(false);
    expect(readPlainText(detachedLabel.components.text?.doc)).toBe(
      'Detached label',
    );
    expect(
      textFragmentToPmJson(detachedLabel.components.text!.doc),
    ).toMatchObject({
      content: [
        {
          attrs: { textAlign: 'center' },
          content: [
            {
              text: 'Detached label',
              marks: [
                {
                  type: 'fontSize',
                  attrs: { value: 24, variableRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(detachedNested.components.instance).toEqual({
      mainComponentId: swappedTarget.set.id,
      activeVariantId: swappedTarget.variant.id,
    });
    for (const child of detachedChildren) {
      expect(child.components.componentPropertyRefs).toBeUndefined();
    }

    const snapshot = encodeNativeSceneSnapshot(graph, [instance.id]);
    expect(
      encodeNativeSceneSnapshot(
        decodeNativeSceneSnapshot(snapshot),
        snapshot.rootIds,
      ),
    ).toEqual(snapshot);
  });

  it('materializes a text override when the component label starts empty', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'placeholder' },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'label',
            name: 'Label',
            type: 'text',
            defaultValue: '',
          },
        ],
      },
    });
    graph.addNode(set);
    const variant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: false },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const emptyLabel = createTestNode('text', {
      componentPropertyRefs: { characters: 'label' },
    });
    emptyLabel.components.text!.doc = buildTextDocFragment([{ runs: [] }]);
    graph.addNode(emptyLabel, variant.id);

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    });
    instance.components.componentProperties = {
      values: { label: 'Detached label' },
    };
    graph.addNode(instance);

    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detachedLabel = graph
      .getDescendants(instance.id)
      .find((node) => node.type === 'text')!;
    expect(readPlainText(detachedLabel.components.text?.doc)).toBe(
      'Detached label',
    );
  });
});
