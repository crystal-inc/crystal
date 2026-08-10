import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { listInstanceOverrides } from '@repo/engine/scene';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { switchInstanceVariant } from '@/features/editor/core/operations/component-nodes/switchInstanceVariant';
import { openEditorDoc } from '../../../../_editorDoc';

/**
 * Switching an instance between variants of DIFFERENT natural sizes.
 *
 * Nothing propagates a component's size to its instances, so an instance keeps
 * whatever box it has — and against a differently-sized variant that box reads
 * as a size the user chose. A variant SWITCH is the one moment where the
 * document can tell the two apart: both variants are in hand, so an instance
 * still matching the OLD variant exactly was never resized.
 */

const SMALL = { x: 0, y: 0, width: 240, height: 140, rotation: 0 } as const;
const LARGE = { width: 400, height: 200 } as const;

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A component with a small default variant and a large second one, plus an instance of it. */
async function componentWithTwoSizes() {
  const { doc, graph, cleanup } = await openEditorDoc('switch-variant');
  cleanups.push(cleanup);

  const frame = createTestNode('frame', { transform: { ...SMALL } });
  graph.addNode(frame);
  const component = await createComponent({ nodeIds: [frame.id] });
  const smallVariantId = component.data!.variantIds[0]!;

  const added = await addVariant({ setId: component.data!.setId });
  const largeVariantId = added.data!.variantId;
  // A variant a designer drew bigger. `addVariant` clones, so this is the only
  // way the two ever differ in size.
  await doc.atomic('resize variant', () => {
    graph.updateComponent(largeVariantId, 'transform', { ...LARGE });
  });

  const instance = await createInstance({
    componentSetId: component.data!.setId,
    position: { x: 900, y: 900 },
  });

  return {
    doc,
    graph,
    smallVariantId,
    largeVariantId,
    instanceId: instance.data!.instanceId,
    boxOf: (id: string) => {
      const { width, height } = graph.getNode(id)!.components.transform;
      return { width, height };
    },
  };
}

describe('switchInstanceVariant', () => {
  it('adopts the new variant’s size when the instance was never resized', async () => {
    // Otherwise the switch itself fabricates a `size` override: the menu would
    // offer to reset a change the user never made, and resetting it would snap
    // the instance back to the size of a variant it no longer shows.
    const { doc, graph, largeVariantId, instanceId, boxOf } = await componentWithTwoSizes();
    const before = doc.undo.undoStackLength;

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({ width: LARGE.width, height: LARGE.height });
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
    // The adopted size rides in the switch's own transaction, so one gesture is
    // still one undo entry.
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('adopts it switching back the other way too', async () => {
    const { graph, smallVariantId, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });
    await switchInstanceVariant({ instanceId, variantId: smallVariantId });

    expect(boxOf(instanceId)).toEqual({ width: SMALL.width, height: SMALL.height });
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });

  it('leaves a RESIZED instance at the size the user gave it', async () => {
    // The size is the user's answer, not the component's. Adopting here would
    // silently discard a deliberate change on a switch.
    const { doc, graph, largeVariantId, instanceId, boxOf } = await componentWithTwoSizes();
    await doc.atomic('resize instance', () => {
      graph.updateComponent(instanceId, 'transform', { width: 300, height: 150 });
    });

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({ width: 300, height: 150 });
    // And it still reads as the override it is, so the menu can undo it.
    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
      { kind: 'size', label: 'Size' },
    ]);
  });

  it('preserves the whole box when one dimension has an explicit source', async () => {
    const { doc, graph, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();
    await doc.atomic('bind instance width', () => {
      graph.updateComponent(instanceId, 'valueSources', {
        sources: { 'transform:width': { source: '{card.width}' } },
      });
    });

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({
      width: SMALL.width,
      height: SMALL.height,
    });
    expect(
      graph.getNode(instanceId)!.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{card.width}' });
  });

  it('reports a node that is not an instance', async () => {
    const { graph, largeVariantId, smallVariantId } = await componentWithTwoSizes();

    const result = await switchInstanceVariant({
      instanceId: graph.getNode(smallVariantId)!.id as never,
      variantId: largeVariantId,
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('not-instance');
  });
});
