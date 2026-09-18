import { afterEach, describe, expect, it } from 'vitest';
import { createTestComponentIndex, createTestNode } from '@repo/engine/testing';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { resolveSceneTarget } from '@repo/engine/scene';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { switchInstanceVariant } from '@/features/editor/core/operations/component-nodes/switchInstanceVariant';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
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
      const resolved = resolveSceneTarget({
        pageId: doc.getPages()[0]!.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: id },
      });
      if (resolved === undefined) throw new Error('expected resolved instance');
      const { width, height } = resolved.node.components.transform;
      return { width, height };
    },
  };
}

describe('switchInstanceVariant', () => {
  it('adopts the new variant’s size when the instance was never resized', async () => {
    // Otherwise the switch itself fabricates a `size` override: the menu would
    // offer to reset a change the user never made, and resetting it would snap
    // the instance back to the size of a variant it no longer shows.
    const { doc, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();
    const before = doc.undo.undoStackLength;

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({
      width: LARGE.width,
      height: LARGE.height,
    });
    // The adopted size rides in the switch's own transaction, so one gesture is
    // still one undo entry.
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('adopts it switching back the other way too', async () => {
    const { smallVariantId, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });
    await switchInstanceVariant({ instanceId, variantId: smallVariantId });

    expect(boxOf(instanceId)).toEqual({
      width: SMALL.width,
      height: SMALL.height,
    });
  });

  it('leaves a RESIZED instance at the size the user gave it', async () => {
    // The size is the user's answer, not the component's. Adopting here would
    // silently discard a deliberate change on a switch.
    const { graph, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();
    await commitEditIntents(
      'Resize instance',
      [
        createSetPropertyIntent(
          { kind: 'node', nodeId: instanceId },
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          300,
        ),
        createSetPropertyIntent(
          { kind: 'node', nodeId: instanceId },
          {
            kind: 'component-field',
            component: 'transform',
            path: ['height'],
          },
          150,
        ),
      ],
      graph,
    );

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({ width: 300, height: 150 });
  });

  it('preserves the whole box when one dimension has an explicit source', async () => {
    const { graph, largeVariantId, instanceId, boxOf } =
      await componentWithTwoSizes();
    await commitEditIntents(
      'Bind instance width',
      [
        {
          kind: 'set-binding-source',
          target: { kind: 'node', nodeId: instanceId },
          binding: { kind: 'transform', field: 'width' },
          source: { source: '{card.width}' },
        },
      ],
      graph,
    );

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    expect(boxOf(instanceId)).toEqual({
      width: SMALL.width,
      height: SMALL.height,
    });
    const widthOverride = graph
      .getNode(instanceId)!
      .components.instanceOverrides?.properties.find(
        (override) =>
          override.property.kind === 'component-field' &&
          override.property.component === 'transform' &&
          override.property.path[0] === 'width',
      );
    expect(
      widthOverride?.value.kind === 'value'
        ? widthOverride.value.valueSource
        : undefined,
    ).toEqual({ source: '{card.width}' });
  });

  it('keeps local spacing while inheriting structural layout on a variant switch', async () => {
    const { doc, graph, smallVariantId, largeVariantId, instanceId } =
      await componentWithTwoSizes();
    const smallLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal' as const,
      distribution: { mode: 'packed' as const, gap: 10 },
      padding: { ...DEFAULT_FLEX_LAYOUT.padding, left: 5 },
    };
    const largeLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'vertical' as const,
      distribution: { mode: 'packed' as const, gap: 4 },
      padding: { ...DEFAULT_FLEX_LAYOUT.padding, left: 2 },
    };
    await doc.atomic('lay out variants', () => {
      graph.updateComponent(smallVariantId, 'children', {
        ...graph.getNode(smallVariantId)!.components.children!,
        flexLayout: smallLayout,
      });
      graph.updateComponent(largeVariantId, 'children', {
        ...graph.getNode(largeVariantId)!.components.children!,
        flexLayout: largeLayout,
      });
    });
    await commitEditIntents(
      'Override instance spacing',
      [
        createSetPropertyIntent(
          { kind: 'node', nodeId: instanceId },
          {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'distribution', 'gap'],
          },
          20,
        ),
        createSetPropertyIntent(
          { kind: 'node', nodeId: instanceId },
          {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'left'],
          },
          10,
        ),
      ],
      graph,
    );

    await switchInstanceVariant({ instanceId, variantId: largeVariantId });

    const expectResolvedLayout = (direction: 'horizontal' | 'vertical') => {
      const resolved = resolveSceneTarget({
        pageId: doc.getPages()[0]!.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: instanceId },
      })!;
      expect(resolved.node.components.children?.flexLayout).toMatchObject({
        direction,
        distribution: { gap: 20 },
        padding: { left: 10 },
      });
    };

    expectResolvedLayout('vertical');
    await doc.undo.undoAsync();
    expectResolvedLayout('horizontal');
    await doc.undo.redoAsync();
    expectResolvedLayout('vertical');

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, graph.getRootIds()),
    );
    const reloadedResolved = resolveSceneTarget({
      pageId: doc.getPages()[0]!.id,
      graph: reloaded,
      components: createTestComponentIndex(reloaded, doc.getPages()[0]!.id),
      target: { kind: 'node', nodeId: instanceId },
    })!;
    expect(reloadedResolved.node.components.children?.flexLayout).toMatchObject(
      {
        direction: 'vertical',
        distribution: { gap: 20 },
        padding: { left: 10 },
      },
    );
  });

  it('reports a node that is not an instance', async () => {
    const { graph, largeVariantId, smallVariantId } =
      await componentWithTwoSizes();

    const result = await switchInstanceVariant({
      instanceId: graph.getNode(smallVariantId)!.id as never,
      variantId: largeVariantId,
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('not-instance');
  });
});
