import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { NodeId } from '@repo/engine/nodes';
import type { VariantAxis } from '@repo/engine/scene';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { createVariantProperties } from '@/features/editor/core/operations/component-nodes/createVariantProperties';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import {
  addVariantProperty,
  removeVariantProperty,
  renameVariantProperty,
  setVariantPropertyValue,
} from '@/features/editor/core/operations/component-nodes/variantProperties';
import { removeNode } from '@/features/editor/core/operations/removeNode';
import { openEditorDoc } from '../../../../_editorDoc';

/**
 * A component keeps growing after its variant properties exist: every variant
 * must stay reachable from an instance's property menus, whatever is added,
 * and the properties themselves stay editable.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A component whose variants carry `names`, with properties read from them. */
async function componentWithVariants(
  names: readonly string[],
  createProperties = true,
) {
  const { doc, graph, cleanup } = await openEditorDoc('variant-properties');
  cleanups.push(cleanup);
  const frame = createTestNode('frame');
  graph.addNode(frame);
  const component = await createComponent({ nodeIds: [frame.id] });
  const setId = component.data!.setId;
  for (let i = 1; i < names.length; i++) await addVariant({ setId });
  const variantIds = [...graph.getChildIds(setId)] as NodeId[];
  for (const [index, nodeId] of variantIds.entries())
    await renameComponentNode({ nodeId, name: names[index]! });
  if (createProperties)
    await createVariantProperties({ pageId: doc.getPages()[0]!.id, setId });

  const axes = (): readonly VariantAxis[] =>
    graph.getNode(setId)!.components.componentSet!.variantAxes;
  return {
    doc,
    graph,
    setId,
    variantIds,
    axes,
    axis: (name: string) => axes().find((axis) => axis.name === name)!,
    /** A variant's values by property name, as a designer reads them. */
    valuesOf: (id: string) => {
      const { coordinates } = graph.getNode(id)!.components.componentVariant!;
      return Object.fromEntries(
        axes().map((axis) => [axis.name, coordinates[axis.id]]),
      );
    },
    nameOf: (id: string) => graph.getNode(id)!.name,
  };
}

describe('addVariant: a component that already has variant properties', () => {
  it('gives the new variant a value of its own on the last property', async () => {
    const c = await componentWithVariants([
      'Size=Small, State=Default',
      'Size=Small, State=Hover',
    ]);

    const added = await addVariant({ setId: c.setId });
    const variantId = added.data!.variantId;

    expect(c.valuesOf(variantId)).toEqual({
      Size: 'Small',
      State: 'Variant 3',
    });
    expect(c.axis('State').values).toEqual(['Default', 'Hover', 'Variant 3']);
    expect(c.nameOf(variantId)).toBe('Size=Small, State=Variant 3');
  });

  it('makes the new variant reachable from an instance menu', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const { variantId } = (await addVariant({ setId: c.setId })).data!;
    const { instanceId } = (
      await createInstance({
        componentSetId: c.setId,
        position: { x: 900, y: 900 },
      })
    ).data!;

    await setInstanceProperty({
      instanceId,
      defId: c.axis('State').id,
      value: 'Variant 3',
    });

    expect(c.graph.getNode(instanceId)!.components.instance!.variantId).toBe(
      variantId,
    );
  });

  it('makes it reachable from an instance that differs on another property too', async () => {
    const c = await componentWithVariants([
      'Size=Small, State=Default',
      'Size=Large, State=Default',
    ]);
    const { variantId } = (await addVariant({ setId: c.setId })).data!;
    const { instanceId } = (
      await createInstance({
        componentSetId: c.setId,
        position: { x: 900, y: 900 },
      })
    ).data!;

    await setInstanceProperty({
      instanceId,
      defId: c.axis('State').id,
      value: 'Variant 3',
    });

    expect(c.graph.getNode(instanceId)!.components.instance!.variantId).toBe(
      variantId,
    );
  });

  it('calls the value what it calls the variant, when variants have names of their own', async () => {
    const c = await componentWithVariants(['Default', 'Hover'], false);
    await addVariantProperty({ setId: c.setId, name: 'State' });

    const { variantId } = (await addVariant({ setId: c.setId })).data!;

    expect(c.valuesOf(variantId)).toEqual({ State: c.nameOf(variantId) });
  });

  it('leaves the other variants with the values they show', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const [first, second] = c.variantIds;
    const { id } = c.axis('State');
    await c.doc.atomic('Let the property and its variants come apart', () => {
      c.graph.updateComponent(first!, 'componentVariant', {
        coordinates: { [id]: 'Focus' },
      });
      c.graph.updateComponent(second!, 'componentVariant', { coordinates: {} });
    });

    await addVariant({ setId: c.setId });

    expect(c.valuesOf(second!)).toEqual({ State: 'Default' });
  });

  it('leaves nothing half written when the variant cannot be added', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const before = c.axes();
    const { updateComponent } = c.graph;
    c.graph.updateComponent = function (id, key, partial) {
      updateComponent.call(this, id, key, partial);
      if (key === 'componentSet') throw new Error('refused');
    };

    const result = await addVariant({ setId: c.setId });

    expect(result.ok).toBe(false);
    expect(c.axes()).toEqual(before);
    expect(c.graph.getChildIds(c.setId)).toEqual(c.variantIds);
  });

  it('never repeats a value that is already taken', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Variant 3']);

    const { variantId } = (await addVariant({ setId: c.setId })).data!;

    expect(c.valuesOf(variantId)).toEqual({ State: 'Variant 4' });
  });

  it('is one undo step', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const before = c.doc.undo.undoStackLength;

    await addVariant({ setId: c.setId });

    expect(c.doc.undo.undoStackLength).toBe(before + 1);
    c.doc.undo.undo();
    expect(c.axis('State').values).toEqual(['Default', 'Hover']);
  });
});

describe('setVariantPropertyValue', () => {
  it('adds a new value and drops the one no variant uses any more', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const { variantId } = (await addVariant({ setId: c.setId })).data!;

    const result = await setVariantPropertyValue({
      variantId,
      axisId: c.axis('State').id,
      value: 'Disabled',
    });

    expect(result.ok).toBe(true);
    expect(c.valuesOf(variantId)).toEqual({ State: 'Disabled' });
    expect(c.axis('State').values).toEqual(['Default', 'Hover', 'Disabled']);
  });

  it('renames a variant that was named after its values, and no other', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const [first, second] = c.variantIds;
    await renameComponentNode({ nodeId: first!, name: 'Base' });
    const axisId = c.axis('State').id;

    await setVariantPropertyValue({ variantId: first!, axisId, value: 'Idle' });
    await setVariantPropertyValue({
      variantId: second!,
      axisId,
      value: 'Focus',
    });

    expect(c.nameOf(first!)).toBe('Base');
    expect(c.nameOf(second!)).toBe('State=Focus');
  });

  it.each([
    ['without spaces', 'Size=Small,State=Hover'],
    ['in another order', 'State=Hover, Size=Small'],
  ])('renames a variant whose name spells its values %s', async (_, name) => {
    const c = await componentWithVariants(['Size=Small, State=Default', name]);

    await setVariantPropertyValue({
      variantId: c.variantIds[1]!,
      axisId: c.axis('State').id,
      value: 'Pressed',
    });

    expect(c.nameOf(c.variantIds[1]!)).toBe('Size=Small, State=Pressed');
  });

  it('puts a new value where the one it replaces was', async () => {
    const c = await componentWithVariants(['Size=S', 'Size=M', 'Size=L']);

    await setVariantPropertyValue({
      variantId: c.variantIds[1]!,
      axisId: c.axis('Size').id,
      value: 'Medium',
    });

    expect(c.axis('Size').values).toEqual(['S', 'Medium', 'L']);
  });

  it('writes a value the variant only showed as the default', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const [, second] = c.variantIds;
    await c.doc.atomic('Write a variant without its value', () => {
      c.graph.updateComponent(second!, 'componentVariant', { coordinates: {} });
    });

    await setVariantPropertyValue({
      variantId: second!,
      axisId: c.axis('State').id,
      value: 'Default',
    });

    expect(c.valuesOf(second!)).toEqual({ State: 'Default' });
  });

  it('leaves nothing half written when the edit fails', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const before = c.axes();
    const { updateComponent } = c.graph;
    c.graph.updateComponent = function (id, key, partial) {
      if (key === 'componentVariant') throw new Error('refused');
      updateComponent.call(this, id, key, partial);
    };

    const result = await setVariantPropertyValue({
      variantId: c.variantIds[1]!,
      axisId: c.axis('State').id,
      value: 'Pressed',
    });

    expect(result.ok).toBe(false);
    expect(c.axes()).toEqual(before);
  });

  it('keeps the default value on the default variant', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);

    await setVariantPropertyValue({
      variantId: c.variantIds[0]!,
      axisId: c.axis('State').id,
      value: 'Idle',
    });

    expect(c.axis('State')).toMatchObject({
      values: ['Idle', 'Hover'],
      defaultValue: 'Idle',
    });
  });

  it('refuses an empty value', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);

    const result = await setVariantPropertyValue({
      variantId: c.variantIds[1]!,
      axisId: c.axis('State').id,
      value: '  ',
    });

    expect(result).toMatchObject({ ok: false, error: { code: 'empty-value' } });
    expect(c.valuesOf(c.variantIds[1]!)).toEqual({ State: 'Hover' });
  });
});

describe('createVariantProperties', () => {
  it('keeps every variant reachable when only some names spell properties', async () => {
    const c = await componentWithVariants(['Default', 'Hover', 'Size=Large']);

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { Size: 'Default' },
      { Size: 'Hover' },
      { Size: 'Large' },
    ]);
    expect(c.axis('Size')).toMatchObject({
      values: ['Default', 'Hover', 'Large'],
      defaultValue: 'Default',
    });
    expect(c.variantIds.map(c.nameOf)).toEqual([
      'Default',
      'Hover',
      'Size=Large',
    ]);
  });
});

describe('deleting a variant', () => {
  it('takes a value no other variant has out of the property', async () => {
    const c = await componentWithVariants([
      'Size=Small, State=Default',
      'Size=Small, State=Hover',
    ]);

    await removeNode({ nodeIds: [c.variantIds[1]!] });

    expect(c.axis('State').values).toEqual(['Default']);
    expect(c.axis('Size').values).toEqual(['Small']);
  });
});

describe('variant properties of a component', () => {
  it('adds a property that every variant starts with the same value on', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);

    const result = await addVariantProperty({ setId: c.setId, name: 'Size' });

    expect(result.data!.axisId).toBe(c.axis('Size').id);
    expect(c.axis('Size')).toMatchObject({
      values: ['Default'],
      defaultValue: 'Default',
    });
    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { State: 'Default', Size: 'Default' },
      { State: 'Hover', Size: 'Default' },
    ]);
  });

  it('takes the first property’s values from the variant names, so each stays reachable', async () => {
    const c = await componentWithVariants(['Default', 'Hover']);

    await addVariantProperty({ setId: c.setId, name: 'State' });

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { State: 'Default' },
      { State: 'Hover' },
    ]);
  });

  it('starts from the properties the variant names already spell out', async () => {
    const c = await componentWithVariants(
      ['Style=Primary, Size=Small', 'Style=Ghost, Size=Small'],
      false,
    );

    await addVariantProperty({ setId: c.setId, name: 'State' });

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { Style: 'Primary', Size: 'Small', State: 'Default' },
      { Style: 'Ghost', Size: 'Small', State: 'Default' },
    ]);
    expect(c.nameOf(c.variantIds[1]!)).toBe(
      'Style=Ghost, Size=Small, State=Default',
    );
  });

  it('gives each variant a value when only some names spell properties', async () => {
    const c = await componentWithVariants(
      ['Default', 'Hover', 'Size=Large'],
      false,
    );

    await addVariantProperty({ setId: c.setId, name: 'State' });

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { State: 'Default' },
      { State: 'Hover' },
      { State: 'Size=Large' },
    ]);
  });

  it('takes a free name beside a property the variant names spell out', async () => {
    const c = await componentWithVariants(
      ['Property 1=Default', 'Property 1=Hover'],
      false,
    );

    await addVariantProperty({ setId: c.setId, name: 'Property 1' });

    expect(c.axes().map(({ name }) => name)).toEqual([
      'Property 1',
      'Property 2',
    ]);
  });

  it('does not bring back a property that was removed', async () => {
    const c = await componentWithVariants(['Size=S', 'Size=L']);
    await removeVariantProperty({ setId: c.setId, axisId: c.axis('Size').id });
    expect(c.variantIds.map(c.nameOf)).toEqual(['S', 'L']);

    await addVariantProperty({ setId: c.setId, name: 'State' });

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { State: 'S' },
      { State: 'L' },
    ]);
  });

  it('gives a variant without a name a value all the same', async () => {
    const c = await componentWithVariants(['Default', ' '], false);

    await addVariantProperty({ setId: c.setId, name: 'State' });

    expect(c.valuesOf(c.variantIds[1]!)).toEqual({ State: 'Default' });
  });

  it('renames a property without touching its identity', async () => {
    const c = await componentWithVariants(['State=Default', 'State=Hover']);
    const { id } = c.axis('State');

    await renameVariantProperty({ setId: c.setId, axisId: id, name: 'Mode' });

    expect(c.axes()).toMatchObject([{ id, name: 'Mode' }]);
    expect(c.nameOf(c.variantIds[1]!)).toBe('Mode=Hover');
  });

  it('removes a property from the component and from its variants', async () => {
    const c = await componentWithVariants([
      'Size=Small, State=Default',
      'Size=Large, State=Default',
    ]);

    await removeVariantProperty({ setId: c.setId, axisId: c.axis('State').id });

    expect(c.variantIds.map(c.valuesOf)).toEqual([
      { Size: 'Small' },
      { Size: 'Large' },
    ]);
    expect(
      Object.keys(
        c.graph.getNode(c.variantIds[0]!)!.components.componentVariant!
          .coordinates,
      ),
    ).toEqual([c.axis('Size').id]);
    expect(c.nameOf(c.variantIds[1]!)).toBe('Size=Large');
  });
});

describe('two people editing the same component', () => {
  /** The same component open twice; `sync` brings each what the other did. */
  async function twoEditors(names: readonly string[]) {
    const a = await componentWithVariants(names);
    const doc = await WorkspaceTesting.openFromUpdate(
      { workspaceId: `peer-${Math.random().toString(36).slice(2)}` },
      Y.encodeStateAsUpdate(a.doc.ydoc),
    );
    const page = doc.getPages()[0]!;
    const peer = { doc, page, graph: page.sceneGraph };
    const sync = () => {
      const ours = Y.encodeStateAsUpdate(a.doc.ydoc);
      Y.applyUpdate(a.doc.ydoc, Y.encodeStateAsUpdate(doc.ydoc), 'remote');
      Y.applyUpdate(doc.ydoc, ours, 'remote');
    };
    return { a, peer, sync };
  }

  it('keeps both values when each gives a different variant one', async () => {
    const { a, peer, sync } = await twoEditors([
      'State=Default',
      'State=Hover',
      'State=Focus',
    ]);
    const axisId = a.axis('State').id;
    const [, second, third] = a.variantIds;

    await setVariantPropertyValue({ variantId: second!, axisId, value: 'A' });
    await setVariantPropertyValue(
      { variantId: third!, axisId, value: 'B' },
      peer,
    );
    sync();

    expect(a.valuesOf(second!)).toEqual({ State: 'A' });
    expect(a.valuesOf(third!)).toEqual({ State: 'B' });
  });

  it('still draws, and still lists every value, after one of them undoes', async () => {
    const { a, peer, sync } = await twoEditors([
      'State=Default',
      'State=Hover',
      'State=Focus',
    ]);
    const axisId = a.axis('State').id;
    const [first, second, third] = a.variantIds;

    await setVariantPropertyValue({ variantId: second!, axisId, value: 'A' });
    sync();
    await setVariantPropertyValue(
      { variantId: third!, axisId, value: 'B' },
      peer,
    );
    sync();
    a.doc.undo.undo();

    expect(() => encodeNativeSceneSnapshot(a.graph, [a.setId])).not.toThrow();
    // The next edit of the property puts what is stored right again.
    await setVariantPropertyValue({ variantId: first!, axisId, value: 'Idle' });
    expect([...a.axis('State').values].sort()).toEqual(['B', 'Hover', 'Idle']);
  });
});
