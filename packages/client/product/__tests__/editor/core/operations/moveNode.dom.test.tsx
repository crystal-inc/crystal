import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { moveNode } from '@/features/editor/core/operations/moveNode';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { SceneGeometryProjection } from '@repo/renderer';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  useSceneStore.setState({ graph: null } as never);
});

describe('moveNode (canonical)', () => {
  it('moves a node to a different parent', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const b = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: a.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const result = await moveNode({
      nodeId: child.data!.nodeId,
      newParentId: b.data!.nodeId,
    });
    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getChildIds(b.data!.nodeId)).toContain(
      child.data!.nodeId,
    );
    expect(page.sceneGraph.getChildIds(a.data!.nodeId)).not.toContain(
      child.data!.nodeId,
    );
  });

  it('moves a node to root when newParentId is null', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const parent = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: parent.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const result = await moveNode({
      nodeId: child.data!.nodeId,
      newParentId: null,
    });
    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getRootIds()).toContain(child.data!.nodeId);
  });

  it('reparents between current Flex frames as one undoable public operation', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const source = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
        },
      } as never,
    });
    const target = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 200, y: 0, width: 100, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: source.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({ nodeIds: [source.data!.nodeId] });
    await applyAutoLayout({
      nodeIds: [target.data!.nodeId],
      // This test exercises a Hug target, independently of inferred defaults.
      config: {
        direction: 'vertical',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { top: 10, right: 10, bottom: 10, left: 10 },
      },
    });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 20, max: 80 },
        vertical: { min: 15, max: 90 },
      },
    });
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    const beforeBytes = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [
        source.data!.nodeId,
        target.data!.nodeId,
      ]),
    );

    const moved = await moveNode({
      nodeId: child.data!.nodeId,
      newParentId: target.data!.nodeId,
    });

    expect(moved.ok).toBe(true);
    expect(page.sceneGraph.getNode(child.data!.nodeId)?.parentId).toBe(
      target.data!.nodeId,
    );
    expect(
      page.sceneGraph.getNode(target.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 70,
      height: 50,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 30,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toEqual({
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 20, max: 80 },
        vertical: { min: 15, max: 90 },
      },
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
    const afterBytes = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [
        source.data!.nodeId,
        target.data!.nodeId,
      ]),
    );
    await doc.undo.undoAsync();
    expect(page.sceneGraph.getNode(child.data!.nodeId)?.parentId).toBe(
      source.data!.nodeId,
    );
    expect(
      page.sceneGraph.getNode(target.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 100,
      height: 80,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 30,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 20, max: 80 },
        vertical: { min: 15, max: 90 },
      },
    });
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [
          source.data!.nodeId,
          target.data!.nodeId,
        ]),
      ),
    ).toBe(beforeBytes);

    await doc.undo.redoAsync();
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [
          source.data!.nodeId,
          target.data!.nodeId,
        ]),
      ),
    ).toBe(afterBytes);
    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(page.sceneGraph, [
        source.data!.nodeId,
        target.data!.nodeId,
      ]),
    );
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(reloaded, [
          source.data!.nodeId,
          target.data!.nodeId,
        ]),
      ),
    ).toBe(afterBytes);
  });

  it('rolls back the topology when geometry materialization fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const source = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
        },
      } as never,
    });
    const target = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 200, y: 0, width: 100, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: source.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({ nodeIds: [source.data!.nodeId] });
    await applyAutoLayout({ nodeIds: [target.data!.nodeId] });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await moveNode({
      nodeId: child.data!.nodeId,
      newParentId: target.data!.nodeId,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'move-failed' },
    });
    expect(page.sceneGraph.getNode(child.data!.nodeId)?.parentId).toBe(
      source.data!.nodeId,
    );
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('settles a Hug ancestor after pruning the emptied group', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const outer = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        },
      } as never,
    });
    const group = await insertNode({
      parentId: outer.data!.nodeId,
      node: {
        type: 'group',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    const moved = await insertNode({
      parentId: group.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    await insertNode({
      parentId: outer.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 100, y: 0, width: 30, height: 20, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({
      nodeIds: [outer.data!.nodeId],
      // Keep the surviving child's size as the authored Hug result after pruning.
      config: {
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });

    const result = await moveNode({
      nodeId: moved.data!.nodeId,
      newParentId: null,
    });

    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getNode(group.data!.nodeId)).toBeUndefined();
    expect(
      page.sceneGraph.getNode(outer.data!.nodeId)?.components.transform,
    ).toMatchObject({ width: 30, height: 20 });
  });

  it('returns ok: false for a missing node', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const result = await moveNode({
      nodeId: 'nonexistent-id',
      newParentId: null,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('move-failed');
  });
});
