import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useCornerRadius } from '@/features/editor/ui/properties/hooks/useCornerRadius';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createNode } from '@repo/engine/nodes';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useCornerRadius', () => {
  it('returns uniform value for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 12 } }),
      id: 'a',
    });

    const { result } = renderHook(() => useCornerRadius(['a']), { wrapper });
    expect(result.current.perCorner).toBe(false);
    expect(result.current.uniformValue).toBe(12);
  });

  it('returns MIXED when radii differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 4 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 8 } }),
      id: 'b',
    });

    const { result } = renderHook(() => useCornerRadius(['a', 'b']), { wrapper });
    expect(result.current.cornerRadius).toBe(MIXED);
  });

  it('multi-id setUniform fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 4 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 8 } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useCornerRadius(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setUniform(16);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius).toBe(16);
    expect(page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius).toBe(16);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius).toBe(4);
    expect(page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius).toBe(8);
  });
});
