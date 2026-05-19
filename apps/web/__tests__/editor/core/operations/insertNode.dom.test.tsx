import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';

beforeEach(() => {
  // Reset scene store graph before each test
  useSceneStore.setState({ graph: null } as any);
});

afterEach(() => {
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
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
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
        components: { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } },
      } as never,
    });

    const child = await insertNode({
      parentId: parent.data!.nodeId,
      node: {
        type: 'rect',
        components: { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } },
      } as never,
    });

    expect(child.ok).toBe(true);
    expect(page.sceneGraph.getChildIds(parent.data!.nodeId)).toContain(child.data!.nodeId);
  });
});
