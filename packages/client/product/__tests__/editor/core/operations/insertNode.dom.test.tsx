import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { SceneGeometryProjection } from '@repo/renderer';

beforeEach(() => {
  // Reset scene store graph before each test
  useSceneStore.setState({ graph: null } as any);
});

afterEach(() => {
  vi.restoreAllMocks();
  useSceneStore.setState({ graph: null } as any);
});

describe('insertNode (canonical)', () => {
  it('inserts a frame as a root child when parentId is null', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const result = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.nodeId).toBeDefined();
    expect(page.sceneGraph.getRootIds()).toContain(result.data!.nodeId);
  });

  it('inserts as a child of an existing frame when parentId is set', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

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

    expect(child.ok).toBe(true);
    expect(page.sceneGraph.getChildIds(parent.data!.nodeId)).toContain(
      child.data!.nodeId,
    );
  });

  it('settles a child insertion into a Hug parent in the same undo receipt', async () => {
    const { doc } = await renderWithDoc(<div />);
    const graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
    const parent = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({
      nodeIds: [parent.data!.nodeId],
      // Insertion must settle an authored Hug parent, not change a fixed snapshot.
      config: {
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { top: 10, right: 10, bottom: 10, left: 10 },
      },
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const before = JSON.stringify(
      encodeNativeSceneSnapshot(graph, [parent.data!.nodeId]),
    );

    const child = await insertNode({
      parentId: parent.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 80, y: 90, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });

    expect(child.ok).toBe(true);
    expect(
      graph.getNode(parent.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 70,
      height: 50,
    });
    expect(
      graph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 30,
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await doc.undo.undoAsync();
    expect(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [parent.data!.nodeId])),
    ).toBe(before);
  });

  it('rolls back insertion when geometry projection fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        },
      } as never,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'insert-failed' },
    });
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(baseline);
  });
});
