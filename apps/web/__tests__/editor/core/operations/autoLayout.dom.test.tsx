import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { addAutoLayoutToFrame } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

describe('autoLayout (canonical)', () => {
  it('addAutoLayoutToFrame attaches default layout config to a frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });
    expect(f.ok).toBe(true);

    const result = await addAutoLayoutToFrame({ frameId: f.data!.nodeId });
    expect(result.ok).toBe(true);

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.layout).toBeDefined();
    expect(node.components.children?.layout?.mode).toBe('vertical');
  });

  it('addAutoLayoutToFrame merges overrides from config', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });

    await addAutoLayoutToFrame({ frameId: f.data!.nodeId, config: { mode: 'horizontal' } });

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.layout?.mode).toBe('horizontal');
  });

  it('removeAutoLayoutFromFrame strips layout config and layoutChild from children', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });
    const child = await insertNode({
      parentId: f.data!.nodeId,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } } } as never,
    });

    // Add layout and a layoutChild component on the child
    await addAutoLayoutToFrame({ frameId: f.data!.nodeId });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });

    const removeResult = await removeAutoLayoutFromFrame({ frameId: f.data!.nodeId });
    expect(removeResult.ok).toBe(true);

    const frameNode = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(frameNode.components.children?.layout).toBeNull();

    const childNode = page.sceneGraph.getNode(child.data!.nodeId)!;
    expect(childNode.components.layoutChild).toBeUndefined();
  });

  it('toggleAutoLayout flips state on then off (single frame)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });

    // Toggle on
    const on = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(on.ok).toBe(true);
    expect(page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.layout).toBeDefined();

    // Toggle off
    const off = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(off.ok).toBe(true);
    expect(page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.layout).toBeNull();
  });

  it('toggleAutoLayout wraps a single primitive in a new auto-layout frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const r = await insertNode({
      parentId: null,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } } } as never,
    });

    const result = await toggleAutoLayout({ nodeIds: [r.data!.nodeId] });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(1);
    const wrapper = page.sceneGraph.getNode(result.data!.frameIds[0]!)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children?.layout).toBeDefined();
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
