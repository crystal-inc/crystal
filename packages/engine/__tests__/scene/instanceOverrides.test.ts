import { describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import {
  clearInstanceOverride,
  mergeInstanceOverrides,
  listInstanceOverrides,
  type CollectionKey,
} from '@repo/engine/scene';
import { solidFill } from '@repo/paint';

const VARIANT_BOX = { x: 0, y: 0, width: 240, height: 140, rotation: 0 } as const;

/**
 * A component named as the product names one, with an instance of it.
 *
 * The three names are DELIBERATELY distinct, because production makes them so:
 * `createComponent` names the set from the container ('Card') and its first
 * variant 'Default', and `createInstance` names a new instance after the SET.
 * A fixture that gave the instance the VARIANT's name would agree with a
 * comparison against either one, and would therefore prove nothing about which
 * of them the enumeration reads.
 */
function sceneWithInstance(): {
  graph: ReturnType<typeof createStandaloneSceneGraph>;
  setId: string;
  variantId: string;
  instanceId: string;
} {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createTestNode('frame', { componentSet: { defaultVariantId: 'v' } }),
    name: 'Card',
  };
  graph.addNode(set);
  const variant = { ...createTestNode('frame', { transform: { ...VARIANT_BOX } }), name: 'Default' };
  graph.addNode(variant, set.id);
  const instance = {
    ...createInstanceNode({
      transform: { ...VARIANT_BOX, x: 400 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    }),
    name: 'Card',
  };
  graph.addNode(instance);
  return { graph, setId: set.id, variantId: variant.id, instanceId: instance.id };
}

describe('listInstanceOverrides', () => {
  it('reports nothing for an instance that has diverged in nothing', () => {
    // The answer a menu needs in order to say "there is nothing to reset"
    // instead of offering an action that does nothing.
    const { graph, instanceId } = sceneWithInstance();

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });

  it('reports a collection the instance owns, empty or not', () => {
    // Presence is the override: an instance told to paint nothing is overriding
    // a component that paints something.
    const { graph, instanceId } = sceneWithInstance();
    graph.replaceCollectionItems(instanceId, 'fills', []);

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'collection', key: 'fills', label: 'Fill' },
    ]);
  });

  it('reports a size the instance was resized to, and never its position', () => {
    // Where an instance sits is chosen every time one is placed; how big it is
    // was the component's answer until someone changed this one.
    const { graph, instanceId } = sceneWithInstance();
    graph.updateComponent(instanceId, 'transform', { x: 900, y: 900 });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);

    graph.updateComponent(instanceId, 'transform', { width: 300 });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'size', label: 'Size' },
    ]);
  });

  it('treats bound dimensions as one size override and fully resets it', () => {
    const { graph, instanceId } = sceneWithInstance();
    graph.updateComponent(instanceId, 'valueSources', {
      sources: {
        'transform:width': { source: '{card.width}' },
        'transform:height': { source: '{card.height}' },
        'transform:x': { source: '{card.x}' },
      },
    });

    // Resolved dimensions still equal the variant, but their explicit sources
    // mean the component no longer owns this instance's size.
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'size', label: 'Size' },
    ]);

    graph.updateComponent(instanceId, 'transform', { width: 500, height: 300 });
    expect(
      clearInstanceOverride(graph, instanceId, {
        kind: 'size',
        label: 'Size',
      }),
    ).toBe(true);

    const reset = graph.getNode(instanceId)!;
    expect(reset.components.transform).toMatchObject({
      x: 400,
      width: 240,
      height: 140,
    });
    expect(reset.components.valueSources?.sources).toEqual({
      'transform:x': { source: '{card.x}' },
    });
    expect(listInstanceOverrides(graph, reset)).toEqual([]);
  });

  it('reports a renamed instance', () => {
    const { graph, instanceId } = sceneWithInstance();
    graph.updateNode(instanceId, { name: 'Hero card' });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'name', label: 'Name' },
    ]);
  });

  it('measures the name against the COMPONENT, not the variant it happens to show', () => {
    // `createInstance` names a new instance after the component SET, and the
    // panel header above the menu shows that same name. Comparing against the
    // VARIANT would report a name override on every instance the product has
    // ever made, and accepting the offer would rename the user's layer to
    // 'Default' — or to 'Variant 2' after a switch.
    const { graph, setId, variantId, instanceId } = sceneWithInstance();

    graph.updateNode(variantId, { name: 'Variant 2' });
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);

    graph.updateNode(setId, { name: 'Product card' });
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'name', label: 'Name' },
    ]);
  });

  it('names a property override the way the component names the property', () => {
    // The menu says the author's word for it, not a generated id.
    const { graph, instanceId } = sceneWithInstance();
    const setId = graph.getNode(instanceId)!.components.instance!.mainComponentId;
    graph.updateComponent(setId, 'componentPropertyDefs', {
      definitions: [
        { id: 'def-1', name: 'Show icon', type: 'boolean', defaultValue: true },
      ],
    });
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'def-1': false },
    });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'property', defId: 'def-1', label: 'Show icon' },
    ]);
  });

  it('ignores a value whose definition the component no longer has', () => {
    // A def deleted from the component leaves a value nobody can name, and an
    // unnameable row in a menu is worse than a missing one.
    const { graph, instanceId } = sceneWithInstance();
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'def-gone': 'x' },
    });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });

  it('never reports the variant choice, which is configuration and not a change', () => {
    // Variant axes are stored as component property defs by `syncVariantDefs`
    // and their chosen value lands in `componentProperties.values` like any
    // other property. Offering to reset one would delete the value while
    // `activeVariantId` still points at the chosen variant.
    const { graph, instanceId } = sceneWithInstance();
    const instance = graph.getNode(instanceId)!;
    const setId = instance.components.instance!.mainComponentId;

    graph.updateComponent(setId, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'variant:Size',
          name: 'Size',
          type: 'variant',
          defaultValue: 'S',
          variantOptions: ['S', 'L'],
        },
        { id: 'p-label', name: 'Label', type: 'text', defaultValue: '' },
      ],
    });
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'variant:Size': 'L', 'p-label': 'Buy now' },
    });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'property', defId: 'p-label', label: 'Label' },
    ]);
  });

  it('reports nothing at all for an instance whose only value IS the variant axis', () => {
    // The case a switched-but-otherwise-untouched instance is actually in: one
    // value, and it is the axis. The test above proves the axis is filtered out
    // of a LIST; this one proves the list it leaves behind is empty, which is
    // what the menu reads to grey itself out.
    const { graph, instanceId } = sceneWithInstance();
    const setId = graph.getNode(instanceId)!.components.instance!.mainComponentId;

    graph.updateComponent(setId, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'variant:Size',
          name: 'Size',
          type: 'variant',
          defaultValue: 'S',
          variantOptions: ['S', 'L'],
        },
      ],
    });
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'variant:Size': 'L' },
    });

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });

  it('still reports overrides that do not depend on a missing active variant', () => {
    // A concurrently deleted or otherwise unavailable variant prevents a size
    // comparison, but it does not erase changes stored directly on the
    // instance or the component definition needed to name a property.
    const { graph, setId, variantId, instanceId } = sceneWithInstance();
    graph.updateNode(instanceId, { name: 'Hero card' });
    graph.replaceCollectionItems(instanceId, 'fills', []);
    graph.updateComponent(setId, 'componentPropertyDefs', {
      definitions: [{ id: 'p-label', name: 'Label', type: 'text', defaultValue: '' }],
    });
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'p-label': 'Buy now' },
    });
    graph.removeNode(variantId);

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'name', label: 'Name' },
      { kind: 'collection', key: 'fills', label: 'Fill' },
      { kind: 'property', defId: 'p-label', label: 'Label' },
    ]);
  });

  it('reports nothing for a node that is not an instance', () => {
    const graph = createStandaloneSceneGraph();
    const plain = createTestNode('frame', { fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] } });
    graph.addNode(plain);

    expect(listInstanceOverrides(graph, plain)).toEqual([]);
  });
});

const COLLECTION_SOURCE_CASES: readonly {
  key: CollectionKey;
  ownedSources: Record<string, { source: string }>;
}[] = [
  {
    key: 'fills',
    ownedSources: {
      'fill:fill-1:paint': { source: '{brand.fill}' },
      'fill:fill-1:opacity': { source: '{brand.opacity}' },
    },
  },
  {
    key: 'strokes',
    ownedSources: {
      'stroke:stroke-1:paint': { source: '{brand.border}' },
      'stroke:stroke-1:width': { source: '{border.width}' },
      'borderSide:top:width': { source: '{border.top}' },
    },
  },
  {
    key: 'effects',
    ownedSources: {
      'effect:effect-1:color': { source: '{shadow.color}' },
      'effect:effect-1:radius': { source: '{shadow.radius}' },
    },
  },
];

describe('clearInstanceOverride', () => {
  it.each([
    ['rotation', 41, { rotation: 41, skew: -13 }],
    ['skew', 22, { rotation: 17, skew: 22 }],
  ] as const)(
    'preserves both transform basis fields while clearing size after a partial %s update',
    (field, value, expected) => {
      const { graph, instanceId } = sceneWithInstance();
      graph.updateComponent(instanceId, 'transform', {
        rotation: 17,
        skew: -13,
        width: 500,
        height: 500,
      });
      graph.updateComponent(instanceId, 'transform', { [field]: value });

      clearInstanceOverride(graph, instanceId, { kind: 'size', label: 'Size' });

      expect(graph.getNode(instanceId)?.components.transform).toMatchObject({
        ...expected,
        width: VARIANT_BOX.width,
        height: VARIANT_BOX.height,
      });
    },
  );

  it('drops an owned collection so the variant is the source again', () => {
    const { graph, instanceId } = sceneWithInstance();
    graph.replaceCollectionItems(instanceId, 'fills', [solidFill({ r: 1, g: 0, b: 0, a: 1 })]);

    const changed = clearInstanceOverride(graph, instanceId, {
      kind: 'collection',
      key: 'fills',
      label: 'Fill',
    });

    expect(changed).toBe(true);
    expect(graph.getNode(instanceId)!.components.fills).toBeUndefined();
  });

  it.each(COLLECTION_SOURCE_CASES)(
    'clears $key value sources while preserving unrelated bindings',
    ({ key, ownedSources }) => {
      const { graph, instanceId } = sceneWithInstance();
      graph.replaceCollectionItems(instanceId, key, []);
      graph.updateComponent(instanceId, 'valueSources', {
        sources: {
          ...ownedSources,
          'transform:x': { source: '{position.x}' },
        },
      });

      expect(
        clearInstanceOverride(graph, instanceId, {
          kind: 'collection',
          key,
          label: key,
        }),
      ).toBe(true);

      const reset = graph.getNode(instanceId)!;
      expect(reset.components[key]).toBeUndefined();
      expect(reset.components.valueSources?.sources).toEqual({
        'transform:x': { source: '{position.x}' },
      });
    },
  );

  it('composes collection resets in one transaction', () => {
    const { graph, instanceId } = sceneWithInstance();
    for (const { key } of COLLECTION_SOURCE_CASES) {
      graph.replaceCollectionItems(instanceId, key, []);
    }
    graph.updateComponent(instanceId, 'valueSources', {
      sources: {
        ...COLLECTION_SOURCE_CASES[0]!.ownedSources,
        ...COLLECTION_SOURCE_CASES[1]!.ownedSources,
        ...COLLECTION_SOURCE_CASES[2]!.ownedSources,
        'transform:x': { source: '{position.x}' },
      },
    });

    graph.batchUpdate(() => {
      for (const { key } of COLLECTION_SOURCE_CASES) {
        expect(
          clearInstanceOverride(graph, instanceId, {
            kind: 'collection',
            key,
            label: key,
          }),
        ).toBe(true);
      }
    });

    const reset = graph.getNode(instanceId)!;
    expect(reset.components.fills).toBeUndefined();
    expect(reset.components.strokes).toBeUndefined();
    expect(reset.components.effects).toBeUndefined();
    expect(reset.components.valueSources?.sources).toEqual({
      'transform:x': { source: '{position.x}' },
    });
  });

  it('deletes one property value and leaves the others alone', () => {
    const { graph, instanceId } = sceneWithInstance();
    graph.updateComponent(instanceId, 'componentProperties', {
      values: { 'p-label': 'Buy now', 'p-icon': 'star' },
    });

    clearInstanceOverride(graph, instanceId, { kind: 'property', defId: 'p-label', label: 'Label' });

    expect(graph.getNode(instanceId)!.components.componentProperties!.values).toEqual({
      'p-icon': 'star',
    });
  });

  it('restores the name the COMPONENT gives, not the variant on show', () => {
    // The name a fresh instance is created with, so undoing a rename puts the
    // layer back to what the panel header says — the variant is called
    // 'Default' and must never end up on the layer.
    const { graph, instanceId } = sceneWithInstance();
    graph.updateNode(instanceId, { name: 'Hero card' });

    clearInstanceOverride(graph, instanceId, { kind: 'name', label: 'Name' });

    expect(graph.getNode(instanceId)!.name).toBe('Card');
  });

  it('restores the size without moving the instance', () => {
    // Position is placement, chosen every time an instance is dropped.
    const { graph, instanceId } = sceneWithInstance();
    graph.updateComponent(instanceId, 'transform', { width: 500, height: 500 });

    clearInstanceOverride(graph, instanceId, { kind: 'size', label: 'Size' });

    expect(graph.getNode(instanceId)!.components.transform).toMatchObject({
      x: 400,
      width: 240,
      height: 140,
    });
  });

  it('reports no change when there was nothing to undo', () => {
    // Lets a caller decline to open a transaction, so no empty undo entry.
    const { graph, instanceId } = sceneWithInstance();

    expect(
      clearInstanceOverride(graph, instanceId, { kind: 'collection', key: 'fills', label: 'Fill' }),
    ).toBe(false);
  });

  it('clears an independent override when the active variant is missing', () => {
    const { graph, variantId, instanceId } = sceneWithInstance();
    graph.replaceCollectionItems(instanceId, 'fills', []);
    graph.removeNode(variantId);

    expect(
      clearInstanceOverride(graph, instanceId, {
        kind: 'collection',
        key: 'fills',
        label: 'Fill',
      }),
    ).toBe(true);
    expect(graph.getNode(instanceId)!.components.fills).toBeUndefined();
  });
});

describe('mergeInstanceOverrides', () => {
  it('offers the union across a selection', () => {
    // One instance overriding its fill and another its size give a menu that
    // offers both; each entry resets it wherever it exists.
    const rows = mergeInstanceOverrides([
      [{ kind: 'collection', key: 'fills', label: 'Fill' }],
      [{ kind: 'size', label: 'Size' }],
    ]);

    expect(rows.map((row) => row.label)).toEqual(['Fill', 'Size']);
  });

  it('folds descriptors that read the same into one row', () => {
    // Two components can each define a property named "Label". Keyed by defId
    // the menu would print the same word twice with no way to tell them apart.
    const rows = mergeInstanceOverrides([
      [{ kind: 'property', defId: 'a', label: 'Label' }],
      [{ kind: 'property', defId: 'b', label: 'Label' }],
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]!.overrides).toEqual([
      { kind: 'property', defId: 'a', label: 'Label' },
      { kind: 'property', defId: 'b', label: 'Label' },
    ]);
  });

  it('keeps a property that happens to be named after a collection separate', () => {
    const rows = mergeInstanceOverrides([
      [{ kind: 'collection', key: 'fills', label: 'Fill' }],
      [{ kind: 'property', defId: 'p', label: 'Fill' }],
    ]);

    expect(rows).toHaveLength(2);
  });
});
