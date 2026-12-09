import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import {
  acquireProjection,
  useCrystalProjection,
} from '@/features/canvas-autocomplete/projection/docProjection';

describe('useCrystalProjection', () => {
  it('renders the live projection and follows document changes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'use-proj-1' });
    const page = doc.getPages()[0]!;
    const { result, unmount } = renderHook(() => useCrystalProjection(doc));
    expect(result.current.pages.map((p) => p.id)).toEqual([page.id]);
    expect(result.current.nodes.has('r1')).toBe(false);

    act(() => {
      page.sceneGraph.addNode({
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        }),
        id: 'r1',
      });
    });
    expect(result.current.nodes.has('r1')).toBe(true);

    // While mounted, the hook's projection is the shared one.
    const handle = acquireProjection(doc);
    expect(handle.projection.current()).toBe(result.current);
    handle.release();

    unmount();
    await doc.destroy();
  });

  it('keeps a stable snapshot across re-renders without a change', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'use-proj-2' });
    const { result, rerender, unmount } = renderHook(() =>
      useCrystalProjection(doc),
    );
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    unmount();
    await doc.destroy();
  });
});
