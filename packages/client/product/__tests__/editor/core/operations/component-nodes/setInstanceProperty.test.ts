import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { listInstanceOverrides } from '@repo/engine/scene';
import { variantAxisId } from '@repo/engine/scene';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import { openEditorDoc } from '../../../../_editorDoc';

/**
 * The per-axis dropdown is how a designer switches variants: the property panel
 * writes the axis VALUE, and this operation resolves it to a variant and moves
 * `variantId`. It is therefore a variant switch too, and owes the same
 * answer about SIZE as the manual variant picker does — an instance left at the
 * outgoing variant's box against a differently-sized incoming one both misdraws
 * and reports a `size` override the user never made.
 */

const SMALL = { x: 0, y: 0, width: 240, height: 140, rotation: 0 } as const;
const LARGE = { width: 400, height: 200 } as const;

const SIZE_AXIS = variantAxisId('axis-size');

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/**
 * A `Size` axis whose two values are drawn at different sizes, plus an instance
 * showing the small one.
 */
async function componentWithASizedAxis() {
  const { doc, graph, cleanup } = await openEditorDoc('set-instance-property');
  cleanups.push(cleanup);

  const frame = createTestNode('frame', { transform: { ...SMALL } });
  graph.addNode(frame);
  const component = await createComponent({ nodeIds: [frame.id] });
  const setId = component.data!.setId;
  const smallVariantId = component.data!.variantIds[0]!;

  const added = await addVariant({ setId });
  const largeVariantId = added.data!.variantId;

  await doc.atomic('define the size axis and draw the large variant', () => {
    graph.updateNode(smallVariantId, { name: 'Size=Small' });
    graph.updateNode(largeVariantId, { name: 'Size=Large' });
    graph.updateComponent(largeVariantId, 'transform', { ...LARGE });
    graph.updateComponent(setId, 'componentSet', {
      defaultVariantId: smallVariantId,
      variantAxes: [
        {
          id: SIZE_AXIS,
          name: 'Size',
          values: ['Small', 'Large'],
          defaultValue: 'Small',
        },
      ],
    });
    graph.updateComponent(smallVariantId, 'componentVariant', {
      coordinates: { [SIZE_AXIS]: 'Small' },
    });
    graph.updateComponent(largeVariantId, 'componentVariant', {
      coordinates: { [SIZE_AXIS]: 'Large' },
    });
  });

  const instance = await createInstance({
    componentSetId: setId,
    position: { x: 900, y: 900 },
  });
  const instanceId = instance.data!.instanceId;

  return {
    doc,
    graph,
    setId,
    smallVariantId,
    largeVariantId,
    instanceId,
    activeVariantOf: (id: string) =>
      graph.getNode(id)!.components.instance!.variantId,
    boxOf: (id: string) => {
      const { width, height } = graph.getNode(id)!.components.transform;
      return { width, height };
    },
  };
}

describe('setInstanceProperty — a VARIANT axis', () => {
  it('adopts the new variant’s size when the instance was never resized', async () => {
    const { doc, graph, largeVariantId, instanceId, activeVariantOf, boxOf } =
      await componentWithASizedAxis();
    const before = doc.undo.undoStackLength;

    await setInstanceProperty({ instanceId, defId: SIZE_AXIS, value: 'Large' });

    expect(activeVariantOf(instanceId)).toBe(largeVariantId);
    expect(boxOf(instanceId)).toEqual({
      width: LARGE.width,
      height: LARGE.height,
    });
    // The point of adopting: the switch must not fabricate an override the menu
    // would then offer to reset.
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual(
      [],
    );
    // The resize rides in the switch's own transaction, so one dropdown change
    // is still one undo entry.
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('adopts it switching back the other way too', async () => {
    const { graph, smallVariantId, instanceId, activeVariantOf, boxOf } =
      await componentWithASizedAxis();

    await setInstanceProperty({ instanceId, defId: SIZE_AXIS, value: 'Large' });
    await setInstanceProperty({ instanceId, defId: SIZE_AXIS, value: 'Small' });

    expect(activeVariantOf(instanceId)).toBe(smallVariantId);
    expect(boxOf(instanceId)).toEqual({
      width: SMALL.width,
      height: SMALL.height,
    });
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual(
      [],
    );
  });

  it('leaves a RESIZED instance at the size the user gave it', async () => {
    // The size is the user's answer, not the component's. Adopting here would
    // silently discard a deliberate change on a dropdown pick.
    const { doc, graph, largeVariantId, instanceId, activeVariantOf, boxOf } =
      await componentWithASizedAxis();
    await doc.atomic('resize instance', () => {
      graph.updateComponent(instanceId, 'transform', {
        width: 300,
        height: 150,
      });
    });

    await setInstanceProperty({ instanceId, defId: SIZE_AXIS, value: 'Large' });

    expect(activeVariantOf(instanceId)).toBe(largeVariantId);
    expect(boxOf(instanceId)).toEqual({ width: 300, height: 150 });
    // And it still reads as the override it is, so the menu can undo it.
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'size', label: 'Size' },
    ]);
  });

  it('leaves the box alone for a property that is not a variant axis', async () => {
    // Only a VARIANT axis moves `variantId`; a typed property stores a
    // value and nothing about the instance's box may move with it.
    const {
      doc,
      graph,
      setId,
      smallVariantId,
      instanceId,
      activeVariantOf,
      boxOf,
    } = await componentWithASizedAxis();
    await doc.atomic('add a text property', () => {
      const defs =
        graph.getNode(setId)!.components.componentPropertyDefs?.definitions ??
        [];
      graph.updateComponent(setId, 'componentPropertyDefs', {
        definitions: [
          ...defs,
          { id: 'label', name: 'Label', type: 'text', defaultValue: '' },
        ],
      });
    });

    await setInstanceProperty({ instanceId, defId: 'label', value: 'Buy now' });

    expect(activeVariantOf(instanceId)).toBe(smallVariantId);
    expect(boxOf(instanceId)).toEqual({
      width: SMALL.width,
      height: SMALL.height,
    });
  });

  it('reports a node that is not an instance', async () => {
    const { smallVariantId } = await componentWithASizedAxis();

    const result = await setInstanceProperty({
      instanceId: smallVariantId,
      defId: SIZE_AXIS,
      value: 'Large',
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('not-instance');
  });
});
