import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

describe('wrapInContainer (canonical)', () => {
  it('wraps two siblings into a new frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } } } as never,
    });
    const b = await insertNode({
      parentId: null,
      node: { type: 'rect', components: { transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 } } } as never,
    });

    const wrap = await wrapInContainer({ nodeIds: [a.data!.nodeId, b.data!.nodeId] });

    expect(wrap.ok).toBe(true);
    expect(wrap.data?.containerId).toBeDefined();
    expect(page.sceneGraph.getChildIds(wrap.data!.containerId)).toEqual(
      expect.arrayContaining([a.data!.nodeId, b.data!.nodeId]),
    );
  });

  it('returns error when nodeIds is empty', async () => {
    await renderWithDoc(<div />);
    const result = await wrapInContainer({ nodeIds: [] });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('wrap-failed');
  });

  it('wrapper frame is a root child when wrapping root nodes', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } } } as never,
    });

    const wrap = await wrapInContainer({ nodeIds: [a.data!.nodeId] });

    expect(wrap.ok).toBe(true);
    expect(page.sceneGraph.getRootIds()).toContain(wrap.data!.containerId);
  });
});
