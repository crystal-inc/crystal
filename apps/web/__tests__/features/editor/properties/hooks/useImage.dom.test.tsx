import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useImage } from '@/features/editor/ui/properties/hooks/useImage';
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

describe('useImage', () => {
  it('returns single image src for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'data:a' } }), id: 'a' });

    const { result } = renderHook(() => useImage(['a']), { wrapper });
    expect(result.current.exists).toBe(true);
    expect(result.current.src).toBe('data:a');
  });

  it('returns MIXED when srcs differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'data:a' } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'data:b' } }), id: 'b' });

    const { result } = renderHook(() => useImage(['a', 'b']), { wrapper });
    expect(result.current.src).toBe(MIXED);
  });

  it('multi-id setter fans out to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'data:a' } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'data:b' } }), id: 'b' });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useImage(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setImage('data:NEW');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.image?.src).toBe('data:NEW');
    expect(page.sceneGraph.getNode('b')?.components.image?.src).toBe('data:NEW');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.image?.src).toBe('data:a');
    expect(page.sceneGraph.getNode('b')?.components.image?.src).toBe('data:b');
  });

  it('exists is false when any node is not an image', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({ ...createNode('image', { image: { src: 'x' } }), id: 'a' });
    page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' });

    const { result } = renderHook(() => useImage(['a', 'b']), { wrapper });
    expect(result.current.exists).toBe(false);
  });
});
