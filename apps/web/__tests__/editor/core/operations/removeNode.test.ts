import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { removeNode } from '@/features/editor/core/operations/removeNode';

/**
 * A group cannot exist empty: deleting its last child removes the group too,
 * cascading up through nested groups — all as ONE undo entry.
 */
describe('removeNode — empty-group cascade', () => {
  let doc: WorkspaceDoc;
  let graph: SceneGraph;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` });
    setCurrentDoc(doc);
    graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
  });

  async function insert(type: string, parentId: string | null): Promise<string> {
    const res = await insertNode({
      parentId: parentId as never,
      node: { type, components: { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 } } } as never,
    });
    expect(res.ok).toBe(true);
    return res.data!.nodeId;
  }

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
});
