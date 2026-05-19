import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { moveNode } from '@/features/editor/core/operations/moveNode';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

describe('moveNode (canonical)', () => {
  it('moves a node to a different parent', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });
    const b = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });
    const child = await insertNode({
      parentId: a.data!.nodeId,
      node: { type: 'rect', components: { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } } } as never,
    });

    const result = await moveNode({ nodeId: child.data!.nodeId, newParentId: b.data!.nodeId });
    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getChildIds(b.data!.nodeId)).toContain(child.data!.nodeId);
    expect(page.sceneGraph.getChildIds(a.data!.nodeId)).not.toContain(child.data!.nodeId);
  });

  it('moves a node to root when newParentId is null', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const parent = await insertNode({
      parentId: null,
      node: { type: 'frame', components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } } as never,
    });
    const child = await insertNode({
      parentId: parent.data!.nodeId,
      node: { type: 'rect', components: { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } } } as never,
    });

    const result = await moveNode({ nodeId: child.data!.nodeId, newParentId: null });
    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getRootIds()).toContain(child.data!.nodeId);
  });

  it('returns ok: false for a missing node', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const result = await moveNode({ nodeId: 'nonexistent-id', newParentId: null });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('move-failed');
  });
});
