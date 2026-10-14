import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { SceneGeometryProjection } from '@repo/renderer';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  useSceneStore.setState({ graph: null } as never);
});

describe('autoLayout (canonical)', () => {
  it('applyAutoLayout on a bare frame attaches fixed snapshot layout config', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const result = await applyAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(result.ok).toBe(true);

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.flexLayout).toEqual({
      mode: 'flex',
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      alignment: { horizontal: 'start', vertical: 'start' },
      distribution: { mode: 'packed', gap: 0 },
      wrap: false,
      counterAxis: { mode: 'auto', gap: 0 },
      stacking: 'last-on-top',
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      strokesIncludedInLayout: false,
    });
    expect(node.components.transform).toMatchObject({
      width: 200,
      height: 200,
    });
  });

  it('applyAutoLayout merges overrides from config', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });

    await applyAutoLayout({
      nodeIds: [f.data!.nodeId],
      config: { direction: 'horizontal' },
    });

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.flexLayout?.direction).toBe('horizontal');
  });

  it('[AL-PROPERTY-018] creates and removes current Flex in one undo step each', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 150, height: 100, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 90, y: 30, width: 20, height: 10, rotation: 0 },
        },
      } as never,
    });
    doc.undo.stopCapturing();
    const beforeCreate = doc.undo.undoStackLength;

    await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(doc.undo.undoStackLength).toBe(beforeCreate + 1);
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 90,
      y: 30,
    });
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 90,
      y: 30,
    });
    await doc.undo.redoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });

    doc.undo.stopCapturing();
    const beforeRemove = doc.undo.undoStackLength;
    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });
    expect(doc.undo.undoStackLength).toBe(beforeRemove + 1);
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
  });

  it('rolls back source semantics when current geometry materialization fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 150, height: 100, rotation: 0 },
        },
      } as never,
    });
    await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 30, y: 20, width: 20, height: 10, rotation: 0 },
        },
      } as never,
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'apply-auto-layout-failed' },
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('re-enables from current child geometry instead of restoring removed semantics', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        },
      } as never,
    });
    const inferredTransforms = [
      { x: 10, y: 110, width: 100, height: 80, rotation: 0 },
      { x: 160, y: 110, width: 100, height: 80, rotation: 0 },
      { x: 280, y: 110, width: 110, height: 80, rotation: 0 },
    ];
    const childIds: string[] = [];
    for (const transform of inferredTransforms) {
      const child = await insertNode({
        parentId: frame.data!.nodeId,
        node: { type: 'rect', components: { transform } } as never,
      });
      childIds.push(child.data!.nodeId);
    }

    await applyAutoLayout({
      nodeIds: [frame.data!.nodeId],
      config: {
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 99 },
      },
    });
    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });
    inferredTransforms.forEach((transform, index) =>
      page.sceneGraph.updateComponent(childIds[index]!, 'transform', transform),
    );
    doc.undo.stopCapturing();
    const beforeReenable = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    const undoBeforeReenable = doc.undo.undoStackLength;

    const reenableResult = await applyAutoLayout({
      nodeIds: [frame.data!.nodeId],
    });

    expect(reenableResult.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(undoBeforeReenable + 1);

    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      distribution: { mode: 'packed', gap: 50 },
      padding: { top: 110, right: 40, bottom: 110, left: 10 },
    });
    for (const [index, id] of childIds.entries()) {
      expect(page.sceneGraph.getNode(id)!.components.transform).toEqual(
        inferredTransforms[index],
      );
    }
    const afterReenable = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );

    await doc.undo.undoAsync();
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
      ),
    ).toBe(beforeReenable);

    await doc.undo.redoAsync();
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
      ),
    ).toBe(afterReenable);

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    expect(
      JSON.stringify(encodeNativeSceneSnapshot(reloaded, [frame.data!.nodeId])),
    ).toBe(afterReenable);
  });

  it('removeAutoLayout strips layout config and layoutChild from children', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: f.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    // Add layout and a layoutChild component on the child
    await applyAutoLayout({ nodeIds: [f.data!.nodeId] });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });

    const removeResult = await removeAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(removeResult.ok).toBe(true);

    const frameNode = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(frameNode.components.children?.flexLayout).toBeUndefined();

    const childNode = page.sceneGraph.getNode(child.data!.nodeId)!;
    expect(childNode.components.layoutChild).toBeUndefined();
  });

  it('removeAutoLayout materializes the resolved current geometry before stripping semantics', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 99, y: 44, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    page.sceneGraph.updateComponent(frame.data!.nodeId, 'children', {
      clipContent: true,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 12, right: 10, bottom: 12, left: 10 },
        strokesIncludedInLayout: true,
      },
    });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });

    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toEqual({
      x: 10,
      y: 12,
      width: 50,
      height: 30,
      rotation: 0,
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toBeUndefined();
    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    expect(
      reloaded.getNode(frame.data!.nodeId)?.components.children?.flexLayout,
    ).toBeUndefined();
    expect(
      reloaded.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({ x: 10, y: 12 });
  });

  it('rolls back removal when current geometry materialization fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 30, height: 20, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await removeAutoLayout({
      nodeIds: [frame.data!.nodeId],
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'remove-auto-layout-failed' },
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('toggleAutoLayout flips state on then off (single frame)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });

    // Toggle on
    const on = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(on.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.flexLayout,
    ).toBeDefined();

    // Toggle off
    const off = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(off.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.flexLayout,
    ).toBeUndefined();
  });

  it('toggleAutoLayout wraps a single primitive in a new auto-layout frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const r = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const result = await toggleAutoLayout({ nodeIds: [r.data!.nodeId] });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(1);
    const wrapper = page.sceneGraph.getNode(result.data!.frameIds[0]!)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children?.flexLayout).toBeDefined();
    expect(wrapper.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(wrapper.components.transform).toMatchObject({
      width: 50,
      height: 50,
    });
    expect(
      page.sceneGraph.getNode(r.data!.nodeId)?.components.layoutChild,
    ).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
    });
    expect(
      page.sceneGraph.getNode(r.data!.nodeId)?.components.transform,
    ).toMatchObject({ x: 0, y: 0, width: 50, height: 50 });
  });

  it('toggleAutoLayout no-ops on empty / unknown nodeIds', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const empty = await toggleAutoLayout({ nodeIds: [] });
    expect(empty.ok).toBe(true);
    expect(empty.data!.frameIds).toHaveLength(0);

    const unknown = await toggleAutoLayout({ nodeIds: ['nonexistent'] });
    expect(unknown.ok).toBe(true);
    expect(unknown.data!.frameIds).toHaveLength(0);
  });
});
