import { afterEach, describe, expect, it } from 'vitest';
import { getWorldTransform } from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import {
  createInstance,
  createInstanceSync,
} from '@/features/editor/core/operations/component-nodes/createInstance';
import { resolveSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { moveNode } from '@/features/editor/core/operations/moveNode';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { openEditorDoc } from '../../../../_editorDoc';

/**
 * Build instances through the real Product operations. Numbered root labels
 * are canonical name overrides; appearance remains inherited from the source.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A component out of one frame, and one instance of it, through the real ops. */
async function componentWithInstance(containerName?: string) {
  const { doc, graph, cleanup } = await openEditorDoc('create-instance');
  cleanups.push(cleanup);
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 140, rotation: 0 },
  });
  graph.addNode(
    containerName === undefined ? frame : { ...frame, name: containerName },
  );

  const component = await createComponent({ nodeIds: [frame.id] });
  expect(component.ok).toBe(true);

  const instance = await createInstance({
    componentSetId: component.data!.setId,
    position: { x: 600, y: 600 },
  });
  expect(instance.ok).toBe(true);

  return {
    doc,
    graph,
    setId: component.data!.setId,
    instanceId: instance.data!.instanceId,
  };
}

describe('createInstance', () => {
  it('places an instance of a component that lives on another page', async () => {
    const { doc, graph, setId } = await componentWithInstance('Remote');
    const otherId = doc.addPage('Other');
    const other = doc.getPage(otherId)!.sceneGraph;
    cleanups.push(attachSceneGraph(other));

    const result = await createInstance({
      componentSetId: setId,
      position: { x: 10, y: 20 },
    });

    expect(result.ok).toBe(true);
    const placed = other.getNode(result.data!.instanceId)!;
    expect(placed.components.instance?.componentSetId).toBe(setId);
    expect(placed.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 240,
      height: 140,
    });
    expect(graph.getNode(result.data!.instanceId)).toBeUndefined();
  });

  it.each([false, true])(
    'copies the initial source rotation once, rotated target parent=%s',
    async (nested) => {
      const {
        doc,
        graph,
        setId,
        instanceId: existingId,
      } = await componentWithInstance('Rotated source');
      const variantId =
        graph.getNode(setId)!.components.componentSet!.defaultVariantId;
      graph.updateComponent(setId, 'transform', { rotation: 25 });
      graph.updateComponent(variantId, 'transform', { rotation: 37 });
      if (nested) {
        const parent = createTestNode('frame', {
          transform: {
            x: 1000,
            y: 1000,
            width: 400,
            height: 400,
            rotation: 30,
          },
        });
        graph.addNode(parent);
      }
      const result = await createInstance({
        componentSetId: setId,
        position: { x: 1200, y: 1200 },
      });
      expect(result.ok).toBe(true);
      if (!result.ok || !result.data)
        throw new Error('Expected a created instance');
      const createdId = result.data.instanceId;
      expect(getWorldTransform(graph, createdId).rotation).toBeCloseTo(62, 8);
      expect(getWorldTransform(graph, createdId).x).toBeCloseTo(1200, 8);
      expect(getWorldTransform(graph, createdId).y).toBeCloseTo(1200, 8);
      expect(graph.getNode(existingId)!.components.transform.rotation).toBe(0);
      const ownPose = { ...graph.getNode(createdId)!.components.transform };
      graph.updateComponent(variantId, 'transform', {
        rotation: -80,
        x: 40,
        y: 80,
      });
      const resolved = resolveSceneTarget({
        pageId: doc.getPages()[0]!.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: createdId },
      });
      expect(resolved!.node.components.transform).toMatchObject({
        x: ownPose.x,
        y: ownPose.y,
        rotation: ownPose.rotation,
      });
      expect(graph.getNode(createdId)!.components.transform).toEqual(ownPose);
    },
  );

  it('duplicates the authored instance label after a semantic rename without changing its raw name', async () => {
    const { doc, graph, instanceId } = await componentWithInstance('Card');
    const rawName = graph.getNode(instanceId)!.name;
    expect(rawName).toBe('Card 1');
    await commitEditIntents('Rename instance', [
      createSetPropertyIntent(
        { kind: 'node', nodeId: instanceId },
        { kind: 'node-field', field: 'name' },
        'Hero 9',
      ),
    ]);
    const resolve = (nodeId: string) =>
      resolveSceneTarget({
        pageId: doc.getPages()[0]!.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId },
      })?.node.name;
    expect(graph.getNode(instanceId)!.name).toBe(rawName);
    expect(resolve(instanceId)).toBe('Hero 9');

    const result = await duplicateNodes({ nodeIds: [instanceId] });
    expect(result.ok).toBe(true);
    if (result.data === undefined) throw new Error('Expected a duplicate');
    const [copyId] = result.data.rootIds;
    expect(copyId).toBeDefined();
    expect(resolve(copyId!)).toBe('Hero 10');
    expect(graph.getNode(copyId!)?.name).toBe('Hero 10');
    expect(graph.getNode(instanceId)!.name).toBe(rawName);
    expect(resolve(instanceId)).toBe('Hero 9');
  });

  it('keeps a reserved instance name effective within the owning operation and undo', async () => {
    const {
      doc,
      graph,
      setId,
      instanceId: sourceId,
    } = await componentWithInstance('Card');
    const historyBefore = doc.undo.undoStackLength;
    const result = await doc.atomic('Paste component variant', () =>
      createInstanceSync(
        { componentSetId: setId, position: { x: 900, y: 600 } },
        { graph, selection: useSelectionStore.getState() },
        'Card 7',
      ),
    );
    expect(result.ok).toBe(true);
    if (result.data === undefined)
      throw new Error('Expected a created instance');
    const instanceId = result.data.instanceId;
    const resolved = resolveSceneTarget({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      target: { kind: 'node', nodeId: instanceId },
    });
    expect(graph.getNode(instanceId)?.name).toBe('Card 7');
    expect(resolved?.node.name).toBe('Card 7');
    expect(graph.getNode(setId)?.name).toBe('Card');
    expect(graph.getNode(sourceId)?.name).toBe('Card 1');
    expect(doc.undo.undoStackLength).toBe(historyBefore + 1);
    doc.undo.undo();
    expect(graph.getNode(instanceId)).toBeUndefined();
    expect(graph.getNode(sourceId)?.name).toBe('Card 1');
  });

  it('produces only the allocated name override and inherits appearance', async () => {
    const { graph, instanceId } = await componentWithInstance();

    const instance = graph.getNode(instanceId)!;
    expect(instance.components.instanceOverrides?.properties).toEqual([
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Component 2' },
      },
    ]);
    expect(instance.components.fills).toBeUndefined();
    expect(instance.components.strokes).toBeUndefined();
    expect(instance.components.effects).toBeUndefined();
  });

  it('names the instance after the component, not after the variant', async () => {
    // The coupling the enumeration reads. Stated here so a future rename of
    // either node fails in the operation that owns the naming.
    const { graph, setId, instanceId } = await componentWithInstance('Card');
    const variantId = graph.getNode(instanceId)!.components.instance!.variantId;

    expect(graph.getNode(setId)!.name).toBe('Card');
    expect(graph.getNode(instanceId)!.name).toBe('Card 1');
    expect(graph.getNode(variantId)!.name).not.toBe(graph.getNode(setId)!.name);
  });

  it('persists the numbered label for an instance of a component built from an unnamed frame', async () => {
    // The default path: a container still carrying its generated name gets the
    // neutral 'Component', so its generated instance label uses that family.
    const { graph, setId, instanceId } = await componentWithInstance();

    expect(graph.getNode(setId)!.name).toBe('Component 1');
    expect(
      graph.getNode(instanceId)!.components.instanceOverrides?.properties,
    ).toEqual([
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Component 2' },
      },
    ]);
  });

  describe('inside a component', () => {
    /** "Button": a component whose variant holds an empty "Icon slot" frame. */
    async function buttonWithIconSlot() {
      const {
        doc,
        graph,
        setId: cardSetId,
      } = await componentWithInstance('Card');
      const button = createTestNode('frame', {
        transform: { x: 2000, y: 0, width: 300, height: 200, rotation: 0 },
      });
      graph.addNode({ ...button, name: 'Button' });
      const slot = createTestNode('frame', {
        transform: { x: 100, y: 50, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode({ ...slot, name: 'Icon slot' }, button.id);
      const component = await createComponent({ nodeIds: [button.id] });
      expect(component.ok).toBe(true);
      const world = getWorldTransform(graph, slot.id);
      return {
        doc,
        graph,
        cardSetId,
        buttonSetId: component.data!.setId,
        slotId: slot.id,
        slotCentre: { x: world.x + 50, y: world.y + 50 },
      };
    }

    it('lands another component in the frame under the point', async () => {
      const { graph, cardSetId, slotId, slotCentre } =
        await buttonWithIconSlot();

      const result = await createInstance({
        componentSetId: cardSetId,
        position: slotCentre,
      });

      expect(result.ok).toBe(true);
      expect(graph.getNode(result.data!.instanceId)!.parentId).toBe(slotId);
    });

    it('never puts a component inside itself, landing above it instead', async () => {
      const { graph, buttonSetId, slotCentre } = await buttonWithIconSlot();

      const result = await createInstance({
        componentSetId: buttonSetId,
        position: slotCentre,
      });

      expect(result.ok).toBe(true);
      const parentId = graph.getNode(result.data!.instanceId)!.parentId;
      const inside = new Set([
        buttonSetId,
        ...graph.getDescendants(buttonSetId).map((node) => node.id),
      ]);
      expect(inside.has(parentId ?? '')).toBe(false);
    });

    it('never puts a component inside one it already holds, from the panel or by a move', async () => {
      const { graph, buttonSetId, slotId, slotCentre } =
        await buttonWithIconSlot();
      // "Badge" holds an instance of "Button": Badge inside Button's "Icon
      // slot" would make Button contain itself.
      const badgeFrame = createTestNode('frame', {
        transform: { x: 5000, y: 0, width: 400, height: 300, rotation: 0 },
      });
      graph.addNode({ ...badgeFrame, name: 'Badge' });
      const held = await createInstance({
        componentSetId: buttonSetId,
        position: { x: 5050, y: 50 },
      });
      expect(graph.getNode(held.data!.instanceId)!.parentId).toBe(
        badgeFrame.id,
      );
      const badge = await createComponent({ nodeIds: [badgeFrame.id] });
      expect(badge.ok).toBe(true);
      const badgeSetId = badge.data!.setId;

      const inserted = await createInstance({
        componentSetId: badgeSetId,
        position: slotCentre,
      });
      expect(inserted.ok).toBe(true);
      expect(graph.getNode(inserted.data!.instanceId)!.parentId).toBe(
        graph.getNode(buttonSetId)!.parentId,
      );

      const moved = await moveNode({
        nodeId: inserted.data!.instanceId,
        newParentId: slotId,
      });
      expect(moved.ok).toBe(false);
      expect(graph.getNode(inserted.data!.instanceId)!.parentId).not.toBe(
        slotId,
      );
    });
  });
});
