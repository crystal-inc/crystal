import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { removeNode } from '@/features/editor/core/operations/removeNode';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';

/**
 * A group cannot exist empty: deleting its last child removes the group too,
 * cascading up through nested groups — all as ONE undo entry.
 */
describe('removeNode — atomic deletion', () => {
  let doc: WorkspaceDoc;
  let graph: SceneGraph;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
  });

  async function insert(
    type: string,
    parentId: string | null,
  ): Promise<string> {
    const res = await insertNode({
      parentId: parentId as never,
      node: {
        type,
        components: {
          transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        },
      } as never,
    });
    expect(res.ok).toBe(true);
    return res.data!.nodeId;
  }

  it('returns remove-failed instead of rejecting when the active graph is unavailable', async () => {
    useSceneStore.setState({ graph: null } as never);

    await expect(
      removeNode({ nodeIds: ['missing' as never] }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'remove-failed' },
    });
  });

  it('removes the group when its only child is deleted, and restores both on undo', async () => {
    const groupId = await insert('group', null);
    const childId = await insert('rect', groupId);

    const res = await removeNode({ nodeIds: [childId as never] });
    expect(res.ok).toBe(true);

    // Both child and the now-empty group are gone.
    expect(graph.getNode(childId)).toBeUndefined();
    expect(graph.getNode(groupId)).toBeUndefined();

    // ONE undo entry: a single undo restores BOTH.
    doc.undo.undo();
    expect(graph.getNode(groupId)).toBeDefined();
    expect(graph.getNode(childId)).toBeDefined();
    expect(graph.getChildIds(groupId)).toContain(childId);
  });

  it('CASCADES: deleting the deep leaf of group→group→child removes all in one undo', async () => {
    const outerId = await insert('group', null);
    const innerId = await insert('group', outerId);
    const leafId = await insert('rect', innerId);

    const res = await removeNode({ nodeIds: [leafId as never] });
    expect(res.ok).toBe(true);

    expect(graph.getNode(leafId)).toBeUndefined();
    expect(graph.getNode(innerId)).toBeUndefined();
    expect(graph.getNode(outerId)).toBeUndefined();

    doc.undo.undo();
    expect(graph.getNode(outerId)).toBeDefined();
    expect(graph.getNode(innerId)).toBeDefined();
    expect(graph.getNode(leafId)).toBeDefined();
  });

  it('keeps a group that still has other children', async () => {
    const groupId = await insert('group', null);
    const aId = await insert('rect', groupId);
    const bId = await insert('rect', groupId);

    const res = await removeNode({ nodeIds: [aId as never] });
    expect(res.ok).toBe(true);

    expect(graph.getNode(aId)).toBeUndefined();
    expect(graph.getNode(groupId)).toBeDefined();
    expect(graph.getChildIds(groupId)).toContain(bId);
  });

  it('leaves an empty FRAME in place (a frame may be empty)', async () => {
    const frameId = await insert('frame', null);
    const childId = await insert('rect', frameId);

    const res = await removeNode({ nodeIds: [childId as never] });
    expect(res.ok).toBe(true);

    expect(graph.getNode(childId)).toBeUndefined();
    expect(graph.getNode(frameId)).toBeDefined();
  });

  it('detaches a used variant and restores the connected instance with one undo', async () => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });
    graph.addNode(createTestNode('rect'), variant.id);
    const instance = createInstanceNode({
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);
    doc.undo.clear();

    const result = await removeNode({ nodeIds: [variant.id as never] });

    expect(result.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(1);
    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);

    await doc.undo.undoAsync();
    expect(graph.getNode(variant.id)).toBeDefined();
    const restored = graph.getNode(instance.id)!;
    expect(hasComponent(restored, 'instance')).toBe(true);
    expect(restored.components.instance?.variantId).toBe(variant.id);
  });

  it('deletes a used ComponentSet and detaches all of its instances in one undo step', async () => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);
    const variants = Array.from({ length: 2 }, () => {
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      });
      graph.addNode(variant, set.id);
      graph.addNode(createTestNode('rect'), variant.id);
      return variant;
    });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variants[0]!.id,
    });
    const instances = variants.map((variant, index) => {
      const instance = createInstanceNode({
        transform: {
          x: 200 + index * 120,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
        },
        componentSetId: set.id,
        variantId: variant.id,
      });
      graph.addNode(instance);
      return instance;
    });
    doc.undo.clear();

    const result = await removeNode({ nodeIds: [set.id as never] });

    expect(result.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(1);
    expect(graph.getNode(set.id)).toBeUndefined();
    for (const instance of instances) {
      expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    }

    await doc.undo.undoAsync();
    expect(graph.getNode(set.id)).toBeDefined();
    for (const [index, instance] of instances.entries()) {
      const restored = graph.getNode(instance.id)!;
      expect(hasComponent(restored, 'instance')).toBe(true);
      expect(restored.components.instance?.componentSetId).toBe(set.id);
      expect(restored.components.instance?.variantId).toBe(variants[index]!.id);
    }
  });

  it('detaches dependent instances on other pages in the same undo step', async () => {
    const sourcePage = doc.getPages()[0]!;
    const consumerPageId = doc.addPage('Consumer');
    const consumerPage = doc.getPage(consumerPageId)!;
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    sourcePage.sceneGraph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    sourcePage.sceneGraph.addNode(variant, set.id);
    sourcePage.sceneGraph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });
    sourcePage.sceneGraph.addNode(createTestNode('rect'), variant.id);
    const instance = createInstanceNode({
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    consumerPage.sceneGraph.addNode(instance);
    const consumerOwner = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'swap',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: set.id,
          },
        ],
      },
    });
    consumerPage.sceneGraph.addNode(consumerOwner);
    const consumerOwnerVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    consumerPage.sceneGraph.addNode(consumerOwnerVariant, consumerOwner.id);
    consumerPage.sceneGraph.updateComponent(consumerOwner.id, 'componentSet', {
      defaultVariantId: consumerOwnerVariant.id,
    });
    const ownerInstancePageId = doc.addPage('Owner instance');
    const ownerInstancePage = doc.getPage(ownerInstancePageId)!;
    const ownerInstance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: consumerOwner.id,
      variantId: consumerOwnerVariant.id,
    });
    ownerInstance.components.componentProperties = {
      values: { swap: set.id },
    };
    ownerInstancePage.sceneGraph.addNode(ownerInstance);
    doc.undo.clear();

    const result = await removeNode({ nodeIds: [set.id as never] });

    expect(result.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(1);
    expect(sourcePage.sceneGraph.getNode(set.id)).toBeUndefined();
    expect(
      hasComponent(consumerPage.sceneGraph.getNode(instance.id)!, 'instance'),
    ).toBe(false);
    expect(
      consumerPage.sceneGraph.getNode(consumerOwner.id)?.components
        .componentPropertyDefs,
    ).toBeUndefined();
    expect(
      ownerInstancePage.sceneGraph.getNode(ownerInstance.id)?.components
        .componentProperties,
    ).toBeUndefined();

    await doc.undo.undoAsync();
    expect(sourcePage.sceneGraph.getNode(set.id)).toBeDefined();
    expect(
      hasComponent(consumerPage.sceneGraph.getNode(instance.id)!, 'instance'),
    ).toBe(true);
    expect(
      consumerPage.sceneGraph.getNode(consumerOwner.id)?.components
        .componentPropertyDefs?.definitions,
    ).toHaveLength(1);
    expect(
      ownerInstancePage.sceneGraph.getNode(ownerInstance.id)?.components
        .componentProperties?.values.swap,
    ).toBe(set.id);
  });

  it('rolls the whole Delete back when a dependent instance cannot be preserved', async () => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });
    const brokenInstance = createInstanceNode({
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: 'missing-variant',
    });
    graph.addNode(brokenInstance);
    doc.undo.clear();

    const result = await removeNode({ nodeIds: [set.id as never] });

    expect(result.ok).toBe(false);
    expect(doc.undo.undoStackLength).toBe(0);
    expect(graph.getNode(set.id)).toBeDefined();
    expect(graph.getNode(variant.id)).toBeDefined();
    expect(hasComponent(graph.getNode(brokenInstance.id)!, 'instance')).toBe(
      true,
    );
  });
});
