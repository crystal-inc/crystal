import { describe, expect, it } from 'vitest';
import { SYS_INDEX, SYS_PARENT_ID, SYS_PLACEMENT } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';

describe('duplicatePage — hierarchy placement', () => {
  it('remaps the composite placement together with the legacy pair', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-placement' });
    const page = doc.getPages()[0]!;
    const frame = { ...createNode('frame', {}), id: 'frame1' };
    page.sceneGraph.addNode(frame);
    page.sceneGraph.addNode({ ...createNode('rect', {}), id: 'a' }, 'frame1');
    page.sceneGraph.addNode({ ...createNode('rect', {}), id: 'b' }, 'frame1');
    page.sceneGraph.reorderChildren('frame1', ['b', 'a']);

    const copy = doc.getPage(doc.duplicatePage(page.id))!;
    const [copyFrame] = copy.sceneGraph.getRootIds();
    const children = copy.sceneGraph.getChildIds(copyFrame!);
    expect(children).toHaveLength(2);
    for (const id of children) {
      const yNode = copy.yNodes.get(id)!;
      expect(yNode.get(SYS_PARENT_ID)).toBe(copyFrame);
      expect(yNode.get(SYS_PLACEMENT)).toEqual({
        parentId: copyFrame,
        index: yNode.get(SYS_INDEX),
      });
    }
    // Same sibling order as the source, under the copied frame.
    expect(children.map((id) => copy.sceneGraph.getNode(id)!.name)).toEqual(
      page.sceneGraph
        .getChildIds('frame1')
        .map((id) => page.sceneGraph.getNode(id)!.name),
    );
    await doc.destroy();
  });
});
